import type { WebDavConnection } from '@okashi/core';

import type { PairingSubtitleCandidate, PairingVideoCandidate } from '../scanner.js';
import type { WebDavEntry } from './client.js';

export interface WebDavScanConnection extends WebDavConnection {
  password?: string;
}

export interface WebDavVideoCandidate extends PairingVideoCandidate {
  connection: WebDavScanConnection;
  entry: WebDavEntry;
}

export interface WebDavSubtitleCandidate extends PairingSubtitleCandidate {
  connection: WebDavScanConnection;
  entry: WebDavEntry;
}

export interface WebDavCandidateOutcome {
  videos: WebDavVideoCandidate[];
  subtitles: WebDavSubtitleCandidate[];
  unavailableMediaConnectionIds: string[];
  unavailableTextConnectionIds: string[];
}
