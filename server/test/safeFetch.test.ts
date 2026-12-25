import { describe, expect, it } from 'vitest';
import { assertPublic, UnsafeUrlError } from '../src/lib/safeFetch.js';

describe('protezione SSRF', () => {
  it.each([
    'http://127.0.0.1/',
    'http://10.0.0.5/',
    'http://192.168.1.10:3000/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://[::ffff:a9fe:a9fe]/',
    'http://[64:ff9b::7f00:1]/',
    'http://[2002:7f00:1::]/',
    'http://[fd00::1]/',
    'http://0.0.0.0/',
  ])('blocca %s', async (url) => {
    await expect(assertPublic(new URL(url))).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it.each(['https://1.1.1.1/', 'http://[2606:4700:4700::1111]/'])('ammette %s', async (url) => {
    await expect(assertPublic(new URL(url))).resolves.toBeUndefined();
  });

  it('solo http(s)', async () => {
    await expect(assertPublic(new URL('file:///etc/passwd'))).rejects.toBeInstanceOf(UnsafeUrlError);
  });
});
