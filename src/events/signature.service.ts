import { Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';

/**
 * HMAC-SHA256 signature check.
 * Header format: x-signature: sha256=<hex hmac of the raw request body>
 * The raw body matters: re-serialising parsed JSON can change whitespace
 * and key order, which would break the signature.
 */
@Injectable()
export class SignatureService {
  sign(rawBody: Buffer | string, secret: string): string {
    const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody);
    return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
  }

  verify(
    rawBody: Buffer | string | undefined,
    signatureHeader: string | undefined,
    secret: string,
  ): boolean {
    if (!rawBody || !signatureHeader || !secret) return false;
    const expected = Buffer.from(this.sign(rawBody, secret));
    const actual = Buffer.from(signatureHeader.trim());
    // timingSafeEqual throws on length mismatch, so check length first.
    if (expected.length !== actual.length) return false;
    return timingSafeEqual(expected, actual);
  }
}
