export type LyricsTimelineServiceErrorCode =
  | 'not-editable'
  | 'conflict'
  | 'read-failed'
  | 'write-failed'
  | 'undo-unavailable'
  | 'undo-conflict'
  | 'empty-edit'
  | 'invalid-source';

export class LyricsTimelineServiceError extends Error {
  readonly code: LyricsTimelineServiceErrorCode;
  readonly httpStatus: number;

  constructor(code: LyricsTimelineServiceErrorCode, message: string, httpStatus: number) {
    super(message);
    this.name = 'LyricsTimelineServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
