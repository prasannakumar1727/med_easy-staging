import { createHash, createHmac } from 'crypto';
import { mkdir, readFile, rename, writeFile } from 'fs/promises';
import net from 'net';
import { dirname, join, resolve } from 'path';
import type { Env } from '../../config/env';
import { AppError } from '../../common/errors';

/** Private storage boundary. Local storage is restricted to development and test. */
export interface Storage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  move(from: string, to: string): Promise<void>;
}

export class LocalStorage implements Storage {
  private root: string;
  constructor(dir: string) {
    this.root = resolve(dir);
  }
  private p(key: string) {
    const f = resolve(join(this.root, key));
    if (!f.startsWith(this.root)) throw new Error('bad key');
    return f;
  }
  async put(key: string, d: Buffer) {
    await mkdir(dirname(this.p(key)), { recursive: true });
    await writeFile(this.p(key), d);
  }
  get(key: string) {
    return readFile(this.p(key));
  }
  async move(a: string, b: string) {
    await mkdir(dirname(this.p(b)), { recursive: true });
    await rename(this.p(a), this.p(b));
  }
}

export interface S3Config {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function encodeS3Key(key: string): string {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * Private S3-compatible object storage adapter using AWS Signature Version 4.
 * Works with AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces, and Backblaze B2.
 * Never issues public URLs; documents are always served through authorized API routes.
 */
export class S3Storage implements Storage {
  constructor(private cfg: S3Config) {
    if (!cfg.bucket || !cfg.region || !cfg.accessKeyId || !cfg.secretAccessKey) {
      throw new Error('S3Storage requires bucket, region, accessKeyId, and secretAccessKey');
    }
  }

  private buildUrl(key: string): URL {
    const cleanKey = encodeS3Key(key);
    if (this.cfg.endpoint) {
      const base = new URL(this.cfg.endpoint);
      const usePath = this.cfg.forcePathStyle !== false;
      if (usePath) {
        base.pathname = `${base.pathname.replace(/\/+$/, '')}/${this.cfg.bucket}/${cleanKey}`;
      } else {
        base.hostname = `${this.cfg.bucket}.${base.hostname}`;
        base.pathname = `/${cleanKey}`;
      }
      return base;
    }
    return new URL(`https://${this.cfg.bucket}.s3.${this.cfg.region}.amazonaws.com/${cleanKey}`);
  }

  private async signAndFetch(
    method: 'PUT' | 'GET' | 'DELETE',
    key: string,
    body?: Buffer,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const url = this.buildUrl(key);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(body ?? Buffer.alloc(0));

    const headers: Record<string, string> = {
      host: url.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...Object.fromEntries(
        Object.entries(extraHeaders).map(([k, v]) => [k.toLowerCase(), v]),
      ),
    };

    const sortedKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k].trim()}\n`).join('');
    const signedHeaders = sortedKeys.join(';');
    const canonicalQuery = Array.from(url.searchParams.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    const canonicalRequest = [
      method,
      url.pathname || '/',
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmac(`AWS4${this.cfg.secretAccessKey}`, dateStamp);
    const kRegion = hmac(kDate, this.cfg.region);
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const { host: _host, ...fetchHeaders } = headers;
    void _host;
    return fetch(url, {
      method,
      headers: fetchHeaders,
      body: body ? new Uint8Array(body) : undefined,
    });
  }

  async put(key: string, data: Buffer): Promise<void> {
    const res = await this.signAndFetch('PUT', key, data, {
      'content-type': 'application/octet-stream',
      'x-amz-server-side-encryption': 'AES256',
    });
    if (!res.ok) {
      throw new Error(`S3 PUT failed (${res.status}) for key ${key}`);
    }
  }

  async get(key: string): Promise<Buffer> {
    const res = await this.signAndFetch('GET', key);
    if (!res.ok) {
      throw new Error(`S3 GET failed (${res.status}) for key ${key}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async move(from: string, to: string): Promise<void> {
    const copySource = `/${this.cfg.bucket}/${encodeS3Key(from)}`;
    const copyRes = await this.signAndFetch('PUT', to, undefined, {
      'x-amz-copy-source': copySource,
      'x-amz-server-side-encryption': 'AES256',
    });
    if (!copyRes.ok) {
      throw new Error(`S3 COPY failed (${copyRes.status}) from ${from} to ${to}`);
    }
    const delRes = await this.signAndFetch('DELETE', from);
    if (!delRes.ok && delRes.status !== 204 && delRes.status !== 404) {
      throw new Error(`S3 DELETE failed (${delRes.status}) for key ${from}`);
    }
  }
}

const uploadsDisabled = async (): Promise<never> => {
  throw new AppError(503, 'UPLOADS_DISABLED', 'File uploads are disabled in this environment');
};

export function createStorageProvider(
  env: Pick<
    Env,
    | 'NODE_ENV'
    | 'STORAGE_PROVIDER'
    | 'LOCAL_STORAGE_DIR'
    | 'S3_BUCKET'
    | 'S3_REGION'
    | 'S3_ENDPOINT'
    | 'S3_ACCESS_KEY_ID'
    | 'S3_SECRET_ACCESS_KEY'
    | 'S3_FORCE_PATH_STYLE'
    | 'FILE_UPLOADS_ENABLED'
  >,
): Storage {
  if (env.FILE_UPLOADS_ENABLED === 'false')
    return { put: uploadsDisabled, get: uploadsDisabled, move: uploadsDisabled };
  if (env.STORAGE_PROVIDER === 's3') {
    if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
      throw new Error(
        'STORAGE_PROVIDER=s3 requires S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY',
      );
    }
    return new S3Storage({
      bucket: env.S3_BUCKET,
      region: env.S3_REGION || 'ap-south-1',
      endpoint: env.S3_ENDPOINT || undefined,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: env.S3_FORCE_PATH_STYLE !== 'false',
    });
  }
  if (env.NODE_ENV === 'production' || env.NODE_ENV === 'staging') {
    throw new Error('Local storage adapter is not allowed in staging/production');
  }
  return new LocalStorage(env.LOCAL_STORAGE_DIR);
}

/** Malware scanning integration boundary. Real deployments use ClamAV (clamd TCP INSTREAM). */
export interface Scanner {
  scan(data: Buffer): Promise<'CLEAN' | 'INFECTED'>;
}

export const devScanner: Scanner = {
  // Development/test only; recognizes EICAR but is NOT a production malware scanner.
  scan: async (d) =>
    d.includes(Buffer.from('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')) ? 'INFECTED' : 'CLEAN',
};

/**
 * Real ClamAV `clamd` TCP INSTREAM protocol client.
 * Fails closed (throws) if clamd is unreachable, times out, or returns an unexpected verdict.
 */
export class ClamAvScanner implements Scanner {
  constructor(
    private host: string,
    private port = 3310,
    private timeoutMs = 15_000,
  ) {}

  scan(data: Buffer): Promise<'CLEAN' | 'INFECTED'> {
    return new Promise((resolvePromise, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      const chunks: Buffer[] = [];
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        fn();
      };

      socket.setTimeout(this.timeoutMs, () => {
        done(() => reject(new Error('ClamAV scan timed out')));
      });
      socket.on('error', (err) => {
        done(() => reject(new Error(`ClamAV unavailable: ${err.message}`)));
      });
      socket.on('data', (chunk) => chunks.push(chunk));
      socket.on('end', () => {
        const reply = Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim();
        if (reply.endsWith('OK')) {
          return done(() => resolvePromise('CLEAN'));
        }
        if (reply.includes('FOUND')) {
          return done(() => resolvePromise('INFECTED'));
        }
        done(() => reject(new Error(`ClamAV unexpected reply: ${reply || '(empty)'}`)));
      });
      socket.on('connect', () => {
        socket.write(Buffer.from('zINSTREAM\0', 'ascii'));
        const chunkSize = 64 * 1024;
        for (let offset = 0; offset < data.length; offset += chunkSize) {
          const slice = data.subarray(offset, offset + chunkSize);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(slice.length, 0);
          socket.write(len);
          socket.write(slice);
        }
        const zero = Buffer.alloc(4, 0);
        socket.write(zero);
      });
    });
  }
}

export function createScanner(
  nodeEnv: Env['NODE_ENV'],
  clamav?: { host?: string; port?: number },
  uploadsEnabled = true,
): Scanner {
  if (!uploadsEnabled) return { scan: uploadsDisabled };
  if (clamav?.host) {
    return new ClamAvScanner(clamav.host, clamav.port ?? 3310);
  }
  if (nodeEnv === 'development' || nodeEnv === 'test') return devScanner;
  throw new Error('A production malware scanner (CLAMAV_HOST) is required in staging/production');
}

export const MAX_BYTES = 5 * 1024 * 1024;
/** Detects the real type from magic bytes; the client-supplied MIME type is ignored. */
export function sniff(d: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (d.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) return 'image/jpeg';
  if (d.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  return null;
}
