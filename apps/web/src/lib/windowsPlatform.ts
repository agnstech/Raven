export function isWindowsPlatform(platform: string): boolean {
  return /^win(dows)?/i.test(platform);
}
