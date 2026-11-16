export type RemoteMediaErrorCode = 'unknown_track' | 'resolve_failed' | 'upstream_failed';

export class RemoteMediaError extends Error {
  readonly code: RemoteMediaErrorCode;
  readonly httpStatus: number;

  constructor(code: RemoteMediaErrorCode, message: string) {
    super(message);
    this.name = 'RemoteMediaError';
    this.code = code;
    this.httpStatus = code === 'unknown_track' ? 404 : 502;
  }
}
