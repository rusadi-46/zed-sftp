import Client from 'ssh2-sftp-client';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { execFile } from 'node:child_process';
import { Connection } from 'vscode-languageserver';
import { SftpConfig, ConfigManager } from './config';
import { FtpTransport } from './ftp-transport';
import { checkHostKey, hostKeyAlgorithms, readKnownHosts } from './known-hosts';

type DirFilter = (filePath: string, isDirectory: boolean) => boolean;

// type mengikuti ssh2-sftp-client: "d" folder, "-" file, "l" symlink.
export interface RemoteEntry {
  name: string;
  type: string;
  size: number;
  modifyTime: number;
}

// Subset API ssh2-sftp-client yang dipakai di sini; FtpTransport mengikuti bentuk yang sama.
interface RemoteTransport {
  connect(options: any): Promise<unknown>;
  end(): Promise<unknown>;
  mkdir(remoteDir: string, recursive?: boolean): Promise<unknown>;
  put(localPath: string, remotePath: string): Promise<unknown>;
  get(remotePath: string, localPath: string): Promise<unknown>;
  delete(remotePath: string): Promise<unknown>;
  list(remotePath: string): Promise<RemoteEntry[]>;
  uploadDir(localDir: string, remoteDir: string, options?: { filter?: DirFilter }): Promise<unknown>;
  downloadDir(remoteDir: string, localDir: string, options?: { filter?: DirFilter }): Promise<unknown>;
  on(event: string, listener: (...args: any[]) => void): unknown;
  removeListener(event: string, listener: (...args: any[]) => void): unknown;
}

const isFtp = (config: SftpConfig) => config.protocol === 'ftp' || config.protocol === 'ftps';

function expandHome(filePath: string): string {
  return filePath === '~' || filePath.startsWith('~/') ? path.join(os.homedir(), filePath.slice(1)) : filePath;
}

const DEFAULT_KNOWN_HOSTS = [
  '~/.ssh/known_hosts',
  '~/.ssh/known_hosts2',
  '/etc/ssh/ssh_known_hosts',
  '/etc/ssh/ssh_known_hosts2',
];

interface Endpoint {
  host: string;
  port: number;
  knownHostsFiles: string[];
  hostKeyAlias?: string;
}

async function resolveEndpoint(host: string, port?: number): Promise<Endpoint> {
  const direct = { host, port: port ?? 22, knownHostsFiles: DEFAULT_KNOWN_HOSTS.map(expandHome) };
  // Host tokens can be expanded by Match exec directives in the user's SSH config.
  if (!/^[a-zA-Z0-9_.:][a-zA-Z0-9_.:%-]*$/.test(host)) return direct;

  const ssh = process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')
    : 'ssh';
  let stdout: string;
  try {
    stdout = await new Promise<string>((resolve, reject) => {
      execFile(ssh, ['-G', '--', host], { timeout: 5000, windowsHide: true }, (error, output) => {
        if (error) reject(error);
        else resolve(output);
      });
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return direct;
    throw new Error(`OpenSSH could not resolve the configuration for ${host}`);
  }

  const hostname = /^hostname[ \t]+(\S+)[ \t]*\r?$/im.exec(stdout)?.[1];
  const sshPort = Number(/^port[ \t]+(\d+)[ \t]*\r?$/im.exec(stdout)?.[1]);
  if (!hostname || !Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) {
    throw new Error(`Invalid endpoint in OpenSSH configuration for ${host}`);
  }
  // File known_hosts dan HostKeyAlias diambil dari konfigurasi OpenSSH agar verifikasi sama dengan `ssh`.
  const files = (name: string) =>
    new RegExp(`^${name}[ \\t]+(.+?)[ \\t]*\\r?$`, 'im').exec(stdout)?.[1].split(/\s+/) ?? [];
  const knownHostsFiles = [...files('userknownhostsfile'), ...files('globalknownhostsfile')]
    .filter((file) => file !== 'none')
    .map(expandHome);
  const hostKeyAlias = /^hostkeyalias[ \t]+(\S+)[ \t]*\r?$/im.exec(stdout)?.[1];
  return {
    host: hostname,
    port: port ?? sshPort,
    knownHostsFiles: knownHostsFiles.length > 0 ? knownHostsFiles : direct.knownHostsFiles,
    hostKeyAlias,
  };
}

export class SftpClient {
  private client: RemoteTransport;
  private config: SftpConfig;
  private connection: Connection;
  private configManager: ConfigManager;
  private isConnected: boolean = false;
  private connectPromise: Promise<void> | null = null;
  private reconnectPromise: Promise<void> | null = null;

  constructor(config: SftpConfig, connection: Connection, configManager: ConfigManager) {
    this.config = config;
    this.connection = connection;
    this.configManager = configManager;
    this.client = this.createTransport(config);
  }

  private createTransport(config: SftpConfig): RemoteTransport {
    const transport: RemoteTransport = isFtp(config) ? new FtpTransport() : new Client();
    // Event dari transport lama yang sudah diganti tidak boleh mengubah status koneksi yang baru.
    const current = (handler: () => void) => () => {
      if (this.client === transport) handler();
    };
    transport.on('close', current(() => this.markDisconnected('closed')));
    transport.on('end', current(() => this.markDisconnected('ended')));
    transport.on('error', (error: unknown) => current(() => this.markDisconnected('failed', error))());
    return transport;
  }

  async updateConfig(config: SftpConfig): Promise<void> {
    if (JSON.stringify(config) === JSON.stringify(this.config)) {
      return;
    }

    await this.disconnect();
    if (isFtp(config) !== isFtp(this.config)) {
      this.client = this.createTransport(config);
    }
    this.config = config;
  }

  private markDisconnected(event: string, error?: unknown): void {
    const wasConnected = this.isConnected;
    this.isConnected = false;

    if (wasConnected) {
      const detail = error instanceof Error ? `: ${error.message}` : '';
      this.connection.console.warn(`${this.protocolName()} connection ${event}${detail}`);
    }
  }

  private async connect(): Promise<void> {
    if (this.isConnected) {
      return;
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = this.establishConnection();

    try {
      await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }

  private protocolName(): string {
    if (this.config.protocol === 'ftp' && this.config.secure) return 'FTPS';
    return (this.config.protocol ?? 'sftp').toUpperCase();
  }

  private async establishConnection(): Promise<void> {
    if (isFtp(this.config)) {
      try {
        await this.client.connect({
          host: this.config.host,
          port: this.config.port,
          username: this.config.username,
          password: this.config.password ?? '',
          secure: this.config.protocol === 'ftps' ? (this.config.secure === 'implicit' ? 'implicit' : true) : (this.config.secure ?? false),
          secureOptions: this.config.secureOptions,
          readyTimeout: this.config.connectTimeout,
        });
        this.isConnected = true;
        this.connection.console.log(`Connected to ${this.config.host} over ${this.protocolName()}`);
      } catch (error) {
        this.isConnected = false;
        throw new Error(`Failed to connect to ${this.protocolName()} server: ${error}`);
      }
      return;
    }

    try {
      const endpoint = await resolveEndpoint(this.config.host, this.config.port);
      const connectConfig: any = {
        host: endpoint.host,
        port: endpoint.port,
        username: this.config.username,
      };
      if (this.config.strictHostKeyChecking !== false) {
        this.verifyHostKey(connectConfig, endpoint);
      }

      // Handle authentication
      if (this.config.password) {
        connectConfig.password = this.config.password;
      } else if (this.config.privateKeyPath) {
        connectConfig.privateKey = fs.readFileSync(expandHome(this.config.privateKeyPath));

        if (this.config.passphrase) {
          connectConfig.passphrase = this.config.passphrase;
        }
      } else if (this.config.agent) {
        if (this.config.agent === '$SSH_AUTH_SOCK') {
          if (!process.env.SSH_AUTH_SOCK) {
            throw new Error(
              'SSH agent authentication requires SSH_AUTH_SOCK to be set in Zed\'s environment',
            );
          }

          connectConfig.agent = process.env.SSH_AUTH_SOCK;
        } else {
          connectConfig.agent = this.config.agent;
        }
      }

      // Connection timeout
      if (this.config.connectTimeout) {
        connectConfig.readyTimeout = this.config.connectTimeout;
      }

      if (this.config.keepalive && this.config.keepalive > 0) {
        connectConfig.keepaliveInterval = this.config.keepalive;
      }

      this.hostKeyError = undefined;
      await this.client.connect(connectConfig);
      this.isConnected = true;
      this.connection.console.log(`Connected to ${this.config.host}`);
    } catch (error) {
      this.isConnected = false;
      throw new Error(`Failed to connect to SFTP server: ${this.hostKeyError ?? error}`);
    }
  }

  private hostKeyError: Error | undefined;

  // Tanpa hostVerifier, ssh2 menerima host key apa pun sehingga penyamar di jaringan bisa
  // menangkap password. Kunci dicocokkan dengan known_hosts milik OpenSSH, seperti `ssh`.
  private verifyHostKey(connectConfig: any, endpoint: Endpoint): void {
    const knownHosts = readKnownHosts(endpoint.knownHostsFiles);
    const names = endpoint.hostKeyAlias
      ? [endpoint.hostKeyAlias]
      : [...new Set([endpoint.host, this.config.host])];
    const label = endpoint.port === 22 ? names[0] : `[${names[0]}]:${endpoint.port}`;

    connectConfig.algorithms = { serverHostKey: hostKeyAlgorithms(knownHosts, names, endpoint.port) };
    connectConfig.hostVerifier = (key: Buffer) => {
      const status = checkHostKey(knownHosts, names, endpoint.port, key);
      if (status === 'match') return true;

      const sshCommand = `ssh${endpoint.port === 22 ? '' : ` -p ${endpoint.port}`} ${this.config.username}@${this.config.host}`;
      this.hostKeyError = new Error(
        status === 'unknown'
          ? `Host key for ${label} is not in known_hosts. Run \`${sshCommand}\` once in a terminal to verify and save it, then retry.`
          : status === 'revoked'
            ? `Host key for ${label} is marked @revoked in known_hosts; refusing to connect.`
            : `Host key for ${label} does not match known_hosts. The server key changed or someone may be intercepting the connection. Verify with the server administrator before updating known_hosts (ssh-keygen -R ${names[0]}).`,
      );
      return false;
    };
  }

  private async disconnect(): Promise<void> {
    this.isConnected = false;

    try {
      await this.client.end();
    } catch (error) {
      this.connection.console.warn(`Failed to close ${this.protocolName()} connection cleanly: ${error}`);
    }
  }

  private isConnectionFailure(error: unknown): boolean {
    if (!this.isConnected) {
      return true;
    }

    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    const message = error instanceof Error ? error.message : String(error);

    return (
      [
        'ECONNABORTED',
        'ECONNRESET',
        'ENOTCONN',
        'EPIPE',
        'ERR_GENERIC_CLIENT',
        'ERR_NOT_CONNECTED',
        'ERR_SOCKET_CLOSED',
        'ERR_STREAM_DESTROYED',
        'ETIMEDOUT',
      ].includes(code) ||
      /No S?FTP connection available|Unexpected (?:close|end) event|socket (?:closed|disconnected)|write after end|Client is closed|Timeout \(control socket\)/i.test(
        message,
      )
    );
  }

  private async executeWithReconnect<T>(
    operationName: string,
    operation: (client: RemoteTransport) => Promise<T>,
  ): Promise<T> {
    await this.connect();

    try {
      return await operation(this.client);
    } catch (error) {
      if (!this.isConnectionFailure(error)) {
        throw error;
      }

      this.connection.console.warn(
        `${this.protocolName()} connection lost during ${operationName}; reconnecting and retrying once`,
      );
      await this.reconnect();
      return operation(this.client);
    }
  }

  async reconnect(): Promise<void> {
    if (this.reconnectPromise) {
      return this.reconnectPromise;
    }

    this.reconnectPromise = this.resetConnection();

    try {
      await this.reconnectPromise;
    } finally {
      this.reconnectPromise = null;
    }
  }

  private async resetConnection(): Promise<void> {
    await this.disconnect();
    await this.connect();
  }

  // Folder transfer harus memakai pola ignore yang sama dengan upload-on-save; tanpa filter ini
  // .git, node_modules, dan .zed/sftp.json (bisa berisi password) ikut terkirim ke server.
  private localFilter(): (localPath: string) => boolean {
    return (localPath) => {
      if (this.configManager.shouldIgnore(localPath)) return false;
      if (this.isSymlinkOutsideContext(localPath)) {
        this.connection.console.warn(`Skipping symlink that points outside the context path: ${localPath}`);
        return false;
      }
      return true;
    };
  }

  // Symlink diikuti saat upload, jadi tautan ke luar context (mis. ke ~/.ssh) bisa mengirim file
  // rahasia ke server. Tautan rusak juga ditolak karena tujuannya tidak bisa diperiksa.
  private isSymlinkOutsideContext(localPath: string): boolean {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(localPath);
    } catch {
      // File yang hilang di tengah transfer bukan symlink; transfernya sendiri yang akan melaporkan error.
      return false;
    }
    if (!stat.isSymbolicLink()) return false;

    let target: string;
    try {
      target = fs.realpathSync(localPath);
    } catch {
      return true;
    }
    const root = fs.realpathSync(this.configManager.getContextPath());
    const relative = path.relative(root, target);
    return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  }

  private remoteFilter(remoteRoot: string, localRoot: string): (remotePath: string) => boolean {
    return (remotePath) => {
      // Nama file datang dari server dan tidak tepercaya: ssh2-sftp-client menulis ke
      // join(localDir, name), sehingga nama seperti "../x" bisa menulis di luar workspace.
      const relative = remotePath.slice(remoteRoot.length).replace(/^\//, '');
      const segments = relative.split('/');
      if (segments.some((segment) => segment === '' || segment === '.' || segment === '..' || segment.includes('\\'))) {
        throw new Error(`Unsafe remote file name: ${remotePath}`);
      }
      return !this.configManager.shouldIgnore(path.join(localRoot, ...segments));
    };
  }

  async uploadFile(localPath: string): Promise<void> {
    try {
      // Use ConfigManager to get remote path (respects context setting)
      const remotePath = this.configManager.getRemotePath(localPath);

      if (!remotePath) {
        this.connection.console.warn(`File is outside context path: ${localPath}`);
        return;
      }

      if (this.isSymlinkOutsideContext(localPath)) {
        throw new Error(`Refusing to upload a symlink that points outside the context path: ${localPath}`);
      }

      const remoteDir = path.posix.dirname(remotePath);

      await this.executeWithReconnect('file upload', async (client) => {
        // Ensure remote directory exists
        await client.mkdir(remoteDir, true);

        // Upload file
        await client.put(localPath, remotePath);
      });
      this.connection.console.log(`Uploaded: ${localPath} -> ${remotePath}`);
    } catch (error) {
      throw new Error(`Failed to upload file: ${error}`);
    }
  }

  async downloadFile(localPath: string): Promise<void> {
    try {
      const remotePath = this.configManager.getRemotePath(localPath);

      if (!remotePath) {
        this.connection.console.warn(`File is outside context path: ${localPath}`);
        return;
      }

      const localDir = path.dirname(localPath);

      // Ensure local directory exists
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }

      // Download file
      await this.executeWithReconnect('file download', (client) => client.get(remotePath, localPath));
      this.connection.console.log(`Downloaded: ${remotePath} -> ${localPath}`);
    } catch (error) {
      throw new Error(`Failed to download file: ${error}`);
    }
  }

  // Mengunduh versi remote ke lokasi lain tanpa menyentuh file lokal; dipakai untuk diff.
  async downloadRemoteCopy(localPath: string, targetPath: string): Promise<void> {
    const remotePath = this.configManager.getRemotePath(localPath);
    if (!remotePath) {
      throw new Error(`File is outside context path: ${localPath}`);
    }

    try {
      await this.executeWithReconnect('remote copy download', (client) => client.get(remotePath, targetPath));
    } catch (error) {
      throw new Error(`Failed to download remote copy of ${remotePath}: ${error}`);
    }
  }

  async uploadFolder(localFolderPath: string): Promise<void> {
    try {
      const remoteFolderPath = this.configManager.getRemotePath(localFolderPath);

      if (!remoteFolderPath) {
        this.connection.console.warn(`Folder is outside context path: ${localFolderPath}`);
        return;
      }

      // Upload directory recursively
      await this.executeWithReconnect('folder upload', (client) =>
        client.uploadDir(localFolderPath, remoteFolderPath, { filter: this.localFilter() }),
      );
      this.connection.console.log(`Uploaded folder: ${localFolderPath} -> ${remoteFolderPath}`);
    } catch (error) {
      throw new Error(`Failed to upload folder: ${error}`);
    }
  }

  async downloadFolder(localFolderPath: string): Promise<void> {
    try {
      const remoteFolderPath = this.configManager.getRemotePath(localFolderPath);

      if (!remoteFolderPath) {
        this.connection.console.warn(`Folder is outside context path: ${localFolderPath}`);
        return;
      }

      // Ensure local directory exists
      if (!fs.existsSync(localFolderPath)) {
        fs.mkdirSync(localFolderPath, { recursive: true });
      }

      // Download directory recursively
      await this.executeWithReconnect('folder download', (client) =>
        client.downloadDir(remoteFolderPath, localFolderPath, {
          filter: this.remoteFilter(remoteFolderPath, localFolderPath),
        }),
      );
      this.connection.console.log(`Downloaded folder: ${remoteFolderPath} -> ${localFolderPath}`);
    } catch (error) {
      throw new Error(`Failed to download folder: ${error}`);
    }
  }

  // Sync selalu berangkat dari context path; workspace root berada di luar context saat `context` diset,
  // sehingga dulu sync diam-diam tidak mengirim apa pun.
  async syncFolder(): Promise<void> {
    const localFolderPath = this.configManager.getContextPath();
    const remoteFolderPath = this.configManager.getRemotePath(localFolderPath);
    if (!remoteFolderPath) {
      throw new Error(`Context path is not configured: ${localFolderPath}`);
    }

    try {
      await this.executeWithReconnect('folder sync', (client) =>
        client.uploadDir(localFolderPath, remoteFolderPath, { filter: this.localFilter() }),
      );
      this.connection.console.log(`Synced folder: ${localFolderPath} -> ${remoteFolderPath}`);
    } catch (error) {
      throw new Error(`Failed to sync folder: ${error}`);
    }
  }

  async syncRemoteToLocal(): Promise<void> {
    const localFolderPath = this.configManager.getContextPath();
    const remoteFolderPath = this.configManager.getRemotePath(localFolderPath);
    if (!remoteFolderPath) {
      throw new Error(`Context path is not configured: ${localFolderPath}`);
    }

    try {
      await this.executeWithReconnect('remote sync', (client) =>
        client.downloadDir(remoteFolderPath, localFolderPath, {
          filter: this.remoteFilter(remoteFolderPath, localFolderPath),
        }),
      );
      this.connection.console.log(`Synced folder: ${remoteFolderPath} -> ${localFolderPath}`);
    } catch (error) {
      throw new Error(`Failed to sync remote to local: ${error}`);
    }
  }

  // Menghapus pasangan remote dari file lokal; file lokal tidak disentuh.
  async deleteRemote(localPath: string): Promise<void> {
    const remotePath = this.configManager.getRemotePath(localPath);
    if (!remotePath) {
      throw new Error(`File is outside context path: ${localPath}`);
    }
    await this.deleteRemoteFile(remotePath);
  }

  // Memberi tahu pemanggil setiap file yang selesai ditransfer di dalam operasi folder.
  onTransfer(listener: (event: { source: string; destination: string }) => void): () => void {
    this.client.on('upload', listener);
    this.client.on('download', listener);
    return () => {
      this.client.removeListener('upload', listener);
      this.client.removeListener('download', listener);
    };
  }

  async listRemote(remotePath: string): Promise<RemoteEntry[]> {
    try {
      const list = await this.executeWithReconnect('remote listing', (client) => client.list(remotePath));
      return list.map(({ name, type, size, modifyTime }) => ({ name, type, size, modifyTime }));
    } catch (error) {
      throw new Error(`Failed to list ${remotePath}: ${error}`);
    }
  }

  // Folder remote yang dipetakan ke context path; explorer tidak boleh naik di atasnya.
  remoteRoot(): string {
    const root = this.configManager.getRemotePath(this.configManager.getContextPath());
    if (!root) throw new Error('Context path is not configured');
    return root;
  }

  async deleteRemoteFile(remotePath: string): Promise<void> {
    try {
      await this.executeWithReconnect('remote file deletion', (client) => client.delete(remotePath));
      this.connection.console.log(`Deleted remote file: ${remotePath}`);
    } catch (error) {
      throw new Error(`Failed to delete remote file: ${error}`);
    }
  }

  async close(): Promise<void> {
    await this.disconnect();
  }
}
