export class WebDavValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebDavValidationError';
  }
}
