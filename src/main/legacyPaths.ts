import { isAbsolute, join } from 'node:path';

export function legacyPaths(platform: NodeJS.Platform, home: string, appData: string, xdgData?: string): string[] {
  const data = platform === 'linux'
    ? xdgData && isAbsolute(xdgData) ? xdgData : join(home, '.local', 'share')
    : appData;
  return [...new Set([data, appData])].flatMap(directory =>
    ['com.nvc.packmate', 'NVC Pack Mate'].map(name => join(directory, name, 'packmate.db')));
}
