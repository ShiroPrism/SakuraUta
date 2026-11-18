export interface WebDavCredentialPayload {
  v: 1;
  passwords: Record<string, string>;
}

export function serializeWebDavCredentials(passwords: Record<string, string>): string {
  const compact: Record<string, string> = {};
  for (const [connectionId, password] of Object.entries(passwords)) {
    if (typeof password === 'string') {
      compact[connectionId] = password;
    }
  }
  return JSON.stringify({ v: 1, passwords: compact } satisfies WebDavCredentialPayload);
}

export function parseWebDavCredentials(value: string): WebDavCredentialPayload | null {
  try {
    const parsed = JSON.parse(value) as Partial<WebDavCredentialPayload>;
    if (parsed.v !== 1 || typeof parsed.passwords !== 'object' || parsed.passwords === null) {
      return null;
    }
    const passwords: Record<string, string> = {};
    for (const [connectionId, password] of Object.entries(parsed.passwords)) {
      if (typeof password === 'string') {
        passwords[connectionId] = password;
      }
    }
    return { v: 1, passwords };
  } catch {
    return null;
  }
}
