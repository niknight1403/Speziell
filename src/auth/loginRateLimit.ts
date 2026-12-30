export function loginRateLimitKey(ip: string, email: string): string {
  return JSON.stringify(['login', ip, email]);
}
