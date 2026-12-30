import http from 'http';
import net from 'net';
import { ClamAvScanner, S3Storage } from '../modules/prescriptions/storage';
import { SmtpEmailProvider } from '../infrastructure/email.service';

describe('S3Storage (AWS SigV4 private object storage)', () => {
  it('signs PUT, GET, and move (COPY+DELETE) requests with AES256 encryption', async () => {
    const store = new Map<string, Buffer>();
    const seenAuth: string[] = [];
    const seenSse: string[] = [];

    const server = http.createServer((req, res) => {
      const key = (req.url ?? '').replace(/^\/test-bucket\//, '');
      if (req.headers.authorization) seenAuth.push(req.headers.authorization);
      if (req.headers['x-amz-server-side-encryption']) {
        seenSse.push(String(req.headers['x-amz-server-side-encryption']));
      }
      if (req.method === 'PUT' && req.headers['x-amz-copy-source']) {
        const srcKey = String(req.headers['x-amz-copy-source']).replace(/^\/test-bucket\//, '');
        const existing = store.get(srcKey);
        if (!existing) {
          res.writeHead(404).end();
          return;
        }
        store.set(key, existing);
        res.writeHead(200).end('<CopyObjectResult/>');
        return;
      }
      if (req.method === 'PUT') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          store.set(key, Buffer.concat(chunks));
          res.writeHead(200).end();
        });
        return;
      }
      if (req.method === 'GET') {
        const data = store.get(key);
        if (!data) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200).end(data);
        return;
      }
      if (req.method === 'DELETE') {
        store.delete(key);
        res.writeHead(204).end();
        return;
      }
      res.writeHead(405).end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as net.AddressInfo).port;
    try {
      const s3 = new S3Storage({
        bucket: 'test-bucket',
        region: 'ap-south-1',
        endpoint: `http://127.0.0.1:${port}`,
        accessKeyId: 'TESTKEY123',
        secretAccessKey: 'TESTSECRET456',
        forcePathStyle: true,
      });
      const payload = Buffer.from('%PDF-1.4 synthetic rx test payload');
      await s3.put('quarantine/rx1', payload);
      await s3.move('quarantine/rx1', 'private/u1/rx1');
      const fetched = await s3.get('private/u1/rx1');
      expect(fetched.equals(payload)).toBe(true);
      await expect(s3.get('quarantine/rx1')).rejects.toThrow(/404/);
      expect(seenAuth.every((a) => a.startsWith('AWS4-HMAC-SHA256 '))).toBe(true);
      expect(seenSse.every((s) => s === 'AES256')).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('ClamAvScanner (clamd TCP INSTREAM)', () => {
  it('detects CLEAN and INFECTED streams and fails closed when unreachable', async () => {
    const server = net.createServer((socket) => {
      let buf = Buffer.alloc(0);
      let headerDone = false;
      const payloadChunks: Buffer[] = [];
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (!headerDone) {
          const nul = buf.indexOf(0);
          if (nul === -1) return;
          headerDone = true;
          buf = buf.subarray(nul + 1);
        }
        while (buf.length >= 4) {
          const len = buf.readUInt32BE(0);
          if (len === 0) {
            const full = Buffer.concat(payloadChunks).toString('utf8');
            const reply = full.includes('EICAR-TEST-SIG')
              ? 'stream: Eicar-Test-Signature FOUND\0'
              : 'stream: OK\0';
            socket.end(reply);
            return;
          }
          if (buf.length < 4 + len) return;
          payloadChunks.push(buf.subarray(4, 4 + len));
          buf = buf.subarray(4 + len);
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as net.AddressInfo).port;
    try {
      const scanner = new ClamAvScanner('127.0.0.1', port, 5_000);
      await expect(scanner.scan(Buffer.from('%PDF-1.4 clean file'))).resolves.toBe('CLEAN');
      await expect(scanner.scan(Buffer.from('EICAR-TEST-SIG payload'))).resolves.toBe('INFECTED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Fail-closed check: closed port MUST reject (never return CLEAN)
    const dead = new ClamAvScanner('127.0.0.1', port, 2_000);
    await expect(dead.scan(Buffer.from('clean'))).rejects.toThrow(/ClamAV/);
  });
});

describe('SmtpEmailProvider (RFC 5321)', () => {
  it('delivers password reset email over SMTP and fails honestly when unreachable', async () => {
    let receivedBody = '';
    const server = net.createServer((socket) => {
      socket.on('error', () => undefined);
      let inData = false;
      socket.write('220 test.smtp ready\r\n');
      socket.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        if (inData) {
          receivedBody += text;
          if (receivedBody.includes('\r\n.\r\n')) {
            inData = false;
            socket.write('250 2.0.0 OK queued\r\n');
          }
          return;
        }
        if (text.startsWith('EHLO')) socket.write('250 test.smtp\r\n');
        else if (text.startsWith('MAIL FROM')) socket.write('250 OK\r\n');
        else if (text.startsWith('RCPT TO')) socket.write('250 OK\r\n');
        else if (text.startsWith('DATA')) {
          inData = true;
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (text.startsWith('QUIT')) socket.end('221 Bye\r\n');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as net.AddressInfo).port;
    try {
      const smtp = new SmtpEmailProvider({
        host: '127.0.0.1',
        port,
        secure: false,
        from: 'noreply@medeasy.test',
      });
      const res = await smtp.send({
        to: 'pilot@medeasy.test',
        subject: 'Password Reset',
        text: 'Reset link: https://medeasy.test/reset-password?token=abc123',
      });
      expect(res.status).toBe('SENT');
      expect(receivedBody).toContain('Subject: Password Reset');
      expect(receivedBody).toContain('token=abc123');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const dead = new SmtpEmailProvider({
      host: '127.0.0.1',
      port,
      secure: false,
      from: 'noreply@medeasy.test',
      timeoutMs: 1_500,
    });
    const failRes = await dead.send({
      to: 'pilot@medeasy.test',
      subject: 'Test',
      text: 'Test',
    });
    expect(failRes.status).toBe('FAILED');
  });
});
