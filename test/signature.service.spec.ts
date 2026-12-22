import { SignatureService } from '../src/events/signature.service';

describe('SignatureService', () => {
  const svc = new SignatureService();
  const secret = 'test-secret';
  const body = Buffer.from(JSON.stringify({ id: 'evt_1', type: 'order.paid' }));

  it('accepts a valid signature', () => {
    const sig = svc.sign(body, secret);
    expect(svc.verify(body, sig, secret)).toBe(true);
  });

  it('rejects a tampered body', () => {
    const sig = svc.sign(body, secret);
    const tampered = Buffer.from(JSON.stringify({ id: 'evt_1', amount: 99999 }));
    expect(svc.verify(tampered, sig, secret)).toBe(false);
  });

  it('rejects the wrong secret', () => {
    const sig = svc.sign(body, 'other-secret');
    expect(svc.verify(body, sig, secret)).toBe(false);
  });

  it('rejects missing or malformed headers without throwing', () => {
    expect(svc.verify(body, undefined, secret)).toBe(false);
    expect(svc.verify(body, 'sha256=short', secret)).toBe(false);
    expect(svc.verify(undefined, svc.sign(body, secret), secret)).toBe(false);
  });
});
