export class WebDavValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebDavValidationError';
  }
}

/** 与既有连接 / 并发索引冲突（HTTP 409）。 */
export class WebDavConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebDavConflictError';
  }
}
