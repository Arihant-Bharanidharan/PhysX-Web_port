/** `physx-web/project` — optional versioned project persistence.
 *
 * OPFS is the primary backend and IndexedDB is the fallback. Both are platform
 * APIs; no third-party storage layer, mandatory server or absolute dev path is
 * involved. SHA-256 comes from Web Crypto (or an injected deterministic digest).
 * An explicit backend that cannot be satisfied throws; it never silently
 * downgrades, and a digest/version mismatch always fails closed.
 */

export type ProjectBackend = "opfs" | "indexeddb";

export interface ProjectErrorLike extends Error {
  readonly code: string;
}

export class ProjectError extends Error implements ProjectErrorLike {
  readonly code: string;

  constructor(code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.name = "ProjectError";
    this.code = code;
    Object.setPrototypeOf(this, ProjectError.prototype);
  }
}

export class ProjectCapabilityError extends ProjectError {
  readonly capability: string;

  constructor(capability: string, reason: string) {
    super("PROJECT_CAPABILITY", `${capability} is unavailable: ${reason}`);
    this.name = "ProjectCapabilityError";
    this.capability = capability;
    Object.setPrototypeOf(this, ProjectCapabilityError.prototype);
  }
}

export class ProjectVersionError extends ProjectError {
  readonly expected: number;
  readonly actual: number;

  constructor(expected: number, actual: number) {
    super("PROJECT_VERSION", `expected version ${expected}, stored version ${String(actual)}`);
    this.name = "ProjectVersionError";
    this.expected = expected;
    this.actual = actual;
    Object.setPrototypeOf(this, ProjectVersionError.prototype);
  }
}

export class ProjectIntegrityError extends ProjectError {
  readonly expected: string;
  readonly actual: string;

  constructor(expected: string, actual: string) {
    super("PROJECT_INTEGRITY", `digest mismatch (expected ${expected}, computed ${actual})`);
    this.name = "ProjectIntegrityError";
    this.expected = expected;
    this.actual = actual;
    Object.setPrototypeOf(this, ProjectIntegrityError.prototype);
  }
}

export class ProjectNotFoundError extends ProjectError {
  readonly name: string;

  constructor(name: string) {
    super("PROJECT_NOT_FOUND", `no stored project named "${name}"`);
    this.name = "ProjectNotFoundError";
    Object.setPrototypeOf(this, ProjectNotFoundError.prototype);
  }
}

/** Minimal structural views of the platform APIs used below. */
export interface DigestSubtleLike {
  digest(algorithm: string, data: ArrayBuffer | Uint8Array): Promise<ArrayBuffer>;
}

export interface CryptoLike { subtle?: DigestSubtleLike }

interface OpfsWritableLike {
  write(data: ArrayBuffer | Uint8Array | string): Promise<void> | void;
  close(): Promise<void> | void;
}

interface OpfsFileLike { arrayBuffer(): Promise<ArrayBuffer> }

interface OpfsFileHandleLike {
  getFile(): Promise<OpfsFileLike>;
  createWritable(): Promise<OpfsWritableLike>;
}

interface OpfsDirectoryLike {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFileHandleLike>;
  removeEntry(name: string): Promise<void>;
  entries(): AsyncIterableIterator<readonly [string, OpfsFileHandleLike]>;
}

interface StorageManagerLike { getDirectory(): Promise<OpfsDirectoryLike> }

interface NavigatorLike { storage?: StorageManagerLike }

export interface IdbRequestLike<T> {
  result: T;
  error: unknown;
  onsuccess: ((event?: unknown) => void) | null;
  onerror: ((event?: unknown) => void) | null;
}

export interface IdbOpenRequestLike extends IdbRequestLike<IdbDatabaseLike> {
  onupgradeneeded: ((event?: unknown) => void) | null;
}

export interface IdbObjectStoreLike {
  put(value: unknown): IdbRequestLike<unknown>;
  get(key: string): IdbRequestLike<unknown>;
  delete(key: string): IdbRequestLike<unknown>;
  getAll(): IdbRequestLike<unknown[]>;
}

export interface IdbTransactionLike { objectStore(name: string): IdbObjectStoreLike }

export interface IdbDatabaseLike {
  objectStoreNames?: { contains(name: string): boolean };
  createObjectStore(name: string, options?: { keyPath?: string }): IdbObjectStoreLike;
  transaction(name: string, mode: string): IdbTransactionLike;
  close(): void;
}

export interface IdbFactoryLike {
  open(name: string, version: number): IdbOpenRequestLike;
}

/** Injectable platform surface — tests supply in-memory fakes. */
export interface ProjectPlatform {
  crypto?: CryptoLike;
  navigator?: NavigatorLike;
  indexedDB?: IdbFactoryLike;
}

export interface ProjectStoreOptions {
  backend?: ProjectBackend;
  /** Web Crypto substitute; must return a lowercase hex SHA-256 digest. */
  digest?: (bytes: Uint8Array) => Promise<string> | string;
  platform?: ProjectPlatform;
}

export interface ProjectEntry {
  readonly name: string;
  readonly version: number;
  readonly digest: string;
  readonly bytes: number;
  readonly updatedAt: string;
  readonly backend: ProjectBackend;
}

export type ProjectSaveResult = ProjectEntry;

export interface ProjectLoadResult extends ProjectEntry {
  readonly bytesView: Uint8Array;
  text(): string;
  json<T = unknown>(): T;
}

export interface ProjectStoreStatus {
  readonly backend: ProjectBackend;
  readonly opfsAvailable: boolean;
  readonly opfsReason: string;
  readonly indexeddbAvailable: boolean;
  readonly indexeddbReason: string;
  readonly digestAvailable: boolean;
  readonly lastFailure: string | null;
}

export interface ProjectStore {
  save(name: string, data: Uint8Array | string | object, options?: { version?: number }): Promise<ProjectSaveResult>;
  load(name: string, options?: { version?: number }): Promise<ProjectLoadResult>;
  list(): Promise<readonly ProjectEntry[]>;
  delete(name: string): Promise<boolean>;
  getStatus(): ProjectStoreStatus;
}

interface ProjectEnvelope {
  format: "physx-web-project";
  version: number;
  digest: string;
  data: string;
  updatedAt: string;
}

const FORMAT = "physx-web-project";
const STORE_NAME = "projects";
const DB_NAME = "physx-web-projects";
const OPFS_SUFFIX = ".project.json";
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    out += B64[b0 >> 2];
    out += B64[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? B64[((b1 & 0x0f) << 2) | (b2 >> 6)] : "=";
    out += i + 2 < bytes.length ? B64[b2 & 0x3f] : "=";
  }
  return out;
}

function base64ToBytes(text: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {
    throw new ProjectError("PROJECT_ENCODING", "stored payload is not valid base64");
  }
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 4) {
    const c0 = text[i]!;
    const c1 = text[i + 1]!;
    const c2 = text[i + 2]!;
    const c3 = text[i + 3]!;
    const n0 = c0 === "=" ? -1 : B64.indexOf(c0);
    const n1 = c1 === "=" ? -1 : B64.indexOf(c1);
    const n2 = c2 === "=" ? -1 : B64.indexOf(c2);
    const n3 = c3 === "=" ? -1 : B64.indexOf(c3);
    if (n0 < 0 || n1 < 0) {
      throw new ProjectError("PROJECT_ENCODING", "stored payload contains an invalid base64 character");
    }
    out.push(((n0 << 2) | (n1 >> 4)) & 0xff);
    if (n2 >= 0) out.push((((n1 & 0x0f) << 4) | (n2 >> 2)) & 0xff);
    if (n3 >= 0) out.push((((n2 & 0x03) << 6) | n3) & 0xff);
  }
  return new Uint8Array(out);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
}

function checkName(name: string): string {
  if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) || name.includes("..")) {
    throw new ProjectError("PROJECT_NAME", "name must be a relative 1-128 char id using [A-Za-z0-9._-], no '..'");
  }
  return name;
}

function checkVersion(version: number | undefined): number {
  if (version === undefined) return 1;
  if (!Number.isInteger(version) || version < 1) {
    throw new ProjectVersionError(1, version);
  }
  return version;
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

function requestToPromise<T>(request: IdbRequestLike<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function globalPlatform(): ProjectPlatform {
  // Integration fix: DOM's navigator.storage.getDirectory() is structurally
  // incompatible with the narrower OpfsDirectoryLike view, so a direct cast
  // from globalThis is rejected under the full project lib set. Go via unknown.
  const g = globalThis as unknown as { crypto?: CryptoLike; navigator?: NavigatorLike; indexedDB?: IdbFactoryLike };
  return { crypto: g.crypto, navigator: g.navigator, indexedDB: g.indexedDB };
}

class ProjectStoreImpl implements ProjectStore {
  private readonly backend: ProjectBackend;
  private readonly platform: ProjectPlatform;
  private readonly digestFn: (bytes: Uint8Array) => Promise<string> | string;
  private directory: OpfsDirectoryLike | null = null;
  private database: Promise<IdbDatabaseLike> | null = null;
  private opfsReason = "not probed";
  private idbReason = "not probed";
  private lastFailure: string | null = null;

  constructor(
    backend: ProjectBackend,
    platform: ProjectPlatform,
    digestFn: (bytes: Uint8Array) => Promise<string> | string,
    directory: OpfsDirectoryLike | null,
    reasons: { opfs: string; idb: string },
  ) {
    this.backend = backend;
    this.platform = platform;
    this.digestFn = digestFn;
    this.directory = directory;
    this.opfsReason = reasons.opfs;
    this.idbReason = reasons.idb;
  }

  private async db(): Promise<IdbDatabaseLike> {
    if (this.database) return this.database;
    const factory = this.platform.indexedDB;
    if (!factory || typeof factory.open !== "function") {
      throw new ProjectCapabilityError("indexeddb", this.idbReason);
    }
    this.database = new Promise<IdbDatabaseLike>((resolve, reject) => {
      let request: IdbOpenRequestLike;
      try {
        request = factory.open(DB_NAME, 1);
      } catch (error) {
        reject(new ProjectCapabilityError("indexeddb", `open() threw: ${String(error)}`));
        return;
      }
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames?.contains?.(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: "name" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new ProjectCapabilityError("indexeddb", `open failed: ${String(request.error)}`));
    });
    return this.database;
  }

  private async read(name: string): Promise<ProjectEnvelope | null> {
    if (this.backend === "opfs") {
      const dir = this.directory!;
      let handle: OpfsFileHandleLike;
      try {
        handle = await dir.getFileHandle(name + OPFS_SUFFIX);
      } catch {
        return null;
      }
      const file = await handle.getFile();
      return JSON.parse(new TextDecoder().decode(await file.arrayBuffer())) as ProjectEnvelope;
    }
    const database = await this.db();
    const store = database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME);
    const value = await requestToPromise<unknown>(store.get(name));
    return value ? (value as ProjectEnvelope) : null;
  }

  private async write(name: string, envelope: ProjectEnvelope): Promise<void> {
    if (this.backend === "opfs") {
      const handle = await this.directory!.getFileHandle(name + OPFS_SUFFIX, { create: true });
      const writable = await handle.createWritable();
      await writable.write(new TextEncoder().encode(JSON.stringify(envelope)));
      await writable.close();
      return;
    }
    const database = await this.db();
    const store = database.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME);
    await requestToPromise(store.put({ ...envelope, name }));
  }

  private toEntry(envelope: ProjectEnvelope, name: string): ProjectEntry {
    return {
      name,
      version: envelope.version,
      digest: envelope.digest,
      bytes: envelope.data.length,
      updatedAt: envelope.updatedAt,
      backend: this.backend,
    };
  }

  private async digestOf(bytes: Uint8Array): Promise<string> {
    let digest: string;
    try {
      digest = await this.digestFn(bytes);
    } catch (error) {
      this.lastFailure = `digest failed: ${String(error)}`;
      throw new ProjectCapabilityError("webcrypto.digest", this.lastFailure);
    }
    if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) {
      this.lastFailure = "digest implementation did not return a 64-char lowercase hex SHA-256";
      throw new ProjectCapabilityError("webcrypto.digest", this.lastFailure);
    }
    return digest;
  }

  async save(
    name: string,
    data: Uint8Array | string | object,
    options: { version?: number } = {},
  ): Promise<ProjectSaveResult> {
    const key = checkName(name);
    const version = checkVersion(options.version);
    let bytes: Uint8Array;
    if (data instanceof Uint8Array) bytes = data.slice();
    else if (typeof data === "string") bytes = new TextEncoder().encode(data);
    else bytes = new TextEncoder().encode(stableStringify(data));
    const digest = await this.digestOf(bytes);
    const envelope: ProjectEnvelope = {
      format: FORMAT,
      version,
      digest,
      data: bytesToBase64(bytes),
      updatedAt: new Date().toISOString(),
    };
    try {
      await this.write(key, envelope);
    } catch (error) {
      this.lastFailure = `write failed: ${String(error)}`;
      throw new ProjectCapabilityError(this.backend, this.lastFailure);
    }
    return this.toEntry(envelope, key);
  }

  async load(name: string, options: { version?: number } = {}): Promise<ProjectLoadResult> {
    const key = checkName(name);
    const envelope = await this.read(key);
    if (!envelope) throw new ProjectNotFoundError(key);
    if (envelope.format !== FORMAT || !Number.isInteger(envelope.version)) {
      throw new ProjectIntegrityError(FORMAT, String(envelope.format));
    }
    if (options.version !== undefined && envelope.version !== options.version) {
      throw new ProjectVersionError(options.version, envelope.version);
    }
    const bytes = base64ToBytes(envelope.data);
    const actual = await this.digestOf(bytes);
    if (actual !== envelope.digest) throw new ProjectIntegrityError(envelope.digest, actual);
    const entry = this.toEntry(envelope, key);
    return {
      ...entry,
      bytesView: bytes,
      text: () => new TextDecoder().decode(bytes),
      json: <T = unknown>() => JSON.parse(new TextDecoder().decode(bytes)) as T,
    };
  }

  async list(): Promise<readonly ProjectEntry[]> {
    const out: ProjectEntry[] = [];
    if (this.backend === "opfs") {
      for await (const [key, handle] of this.directory!.entries()) {
        if (!key.endsWith(OPFS_SUFFIX)) continue;
        const file = await handle.getFile();
        const envelope = JSON.parse(new TextDecoder().decode(await file.arrayBuffer())) as ProjectEnvelope;
        if (envelope.format !== FORMAT || !Number.isInteger(envelope.version)) {
          throw new ProjectIntegrityError(FORMAT, String(envelope.format));
        }
        out.push(this.toEntry(envelope, key.slice(0, -OPFS_SUFFIX.length)));
      }
    } else {
      const database = await this.db();
      const store = database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME);
      const values = await requestToPromise<unknown[]>(store.getAll());
      for (const value of values) {
        const envelope = value as ProjectEnvelope & { name?: string };
        if (!envelope || envelope.format !== FORMAT || typeof envelope.name !== "string") {
          throw new ProjectIntegrityError(FORMAT, "unrecognised IndexedDB record");
        }
        out.push(this.toEntry(envelope, envelope.name));
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async delete(name: string): Promise<boolean> {
    const key = checkName(name);
    if (this.backend === "opfs") {
      try {
        await this.directory!.getFileHandle(key + OPFS_SUFFIX);
      } catch {
        return false;
      }
      try {
        await this.directory!.removeEntry(key + OPFS_SUFFIX);
      } catch (error) {
        this.lastFailure = `delete failed: ${String(error)}`;
        throw new ProjectCapabilityError("opfs", this.lastFailure);
      }
      return true;
    }
    const database = await this.db();
    const store = database.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME);
    const existing = await requestToPromise<unknown>(store.get(key));
    if (!existing) return false;
    await requestToPromise(store.delete(key));
    return true;
  }

  getStatus(): ProjectStoreStatus {
    return {
      backend: this.backend,
      opfsAvailable: this.directory !== null,
      opfsReason: this.opfsReason,
      indexeddbAvailable: typeof this.platform.indexedDB?.open === "function",
      indexeddbReason: this.idbReason,
      digestAvailable: true,
      lastFailure: this.lastFailure,
    };
  }
}

/** Create a project store. OPFS is preferred; IndexedDB is the explicit fallback. */
export async function createProjectStore(options: ProjectStoreOptions = {}): Promise<ProjectStore> {
  const platform = options.platform ?? globalPlatform();

  let digestFn = options.digest;
  if (!digestFn) {
    const subtle = platform.crypto?.subtle;
    if (subtle && typeof subtle.digest === "function") {
      digestFn = async (bytes: Uint8Array) => toHex(new Uint8Array(await subtle.digest("SHA-256", bytes)));
    }
  }
  if (!digestFn) {
    throw new ProjectCapabilityError(
      "webcrypto.digest",
      "no injected digest and no global crypto.subtle.digest on this host",
    );
  }

  let directory: OpfsDirectoryLike | null = null;
  let opfsReason = "navigator.storage.getDirectory() is unavailable";
  const getDirectory = platform.navigator?.storage?.getDirectory;
  if (typeof getDirectory === "function") {
    try {
      directory = await getDirectory.call(platform.navigator!.storage!);
      opfsReason = directory ? "available" : "getDirectory() returned no handle";
      if (!directory) directory = null;
    } catch (error) {
      opfsReason = `getDirectory() threw: ${String(error)}`;
      directory = null;
    }
  }
  const idbAvailable = typeof platform.indexedDB?.open === "function";
  const idbReason = idbAvailable ? "available" : "indexedDB.open is unavailable";

  let backend: ProjectBackend;
  if (options.backend === "opfs") {
    if (!directory) throw new ProjectCapabilityError("opfs", opfsReason);
    backend = "opfs";
  } else if (options.backend === "indexeddb") {
    if (!idbAvailable) throw new ProjectCapabilityError("indexeddb", idbReason);
    backend = "indexeddb";
  } else if (directory) {
    backend = "opfs";
  } else if (idbAvailable) {
    backend = "indexeddb";
  } else {
    throw new ProjectCapabilityError(
      "project.persistence",
      `neither OPFS (${opfsReason}) nor IndexedDB (${idbReason}) is available; no silent fallback`,
    );
  }

  return new ProjectStoreImpl(backend, platform, digestFn, directory, { opfs: opfsReason, idb: idbReason });
}
