export type RemoteMediaErrorCode =
  | 'unknown_track'
  | 'resolve_failed'
  | 'upstream_failed'
  | 'sandbox_unavailable'
  | 'youtube_login_required'
  | 'youtube_unplayable';

const ERROR_HTTP_STATUS: Record<RemoteMediaErrorCode, number> = {
  unknown_track: 404,
  youtube_unplayable: 404,
  youtube_login_required: 403,
  sandbox_unavailable: 503,
  resolve_failed: 502,
  upstream_failed: 502
};

export class RemoteMediaError extends Error {
  readonly code: RemoteMediaErrorCode;
  readonly httpStatus: number;

  constructor(code: RemoteMediaErrorCode, message: string, httpStatusOverride?: number) {
    super(message);
    this.name = 'RemoteMediaError';
    this.code = code;
    this.httpStatus = httpStatusOverride ?? ERROR_HTTP_STATUS[code];
  }
}
