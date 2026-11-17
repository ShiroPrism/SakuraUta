import type { WebDavSource } from '@okashi/core';

import type { PairingSubtitleCandidate, PairingVideoCandidate } from '../scanner.js';
import type { WebDavEntry } from './client.js';

export interface WebDavScanSource extends WebDavSource {
  password?: string;
}

export interface WebDavVideoCandidate extends PairingVideoCandidate {
  source: WebDavScanSource;
  entry: WebDavEntry;
}

export interface WebDavSubtitleCandidate extends PairingSubtitleCandidate {
  source: WebDavScanSource;
  entry: WebDavEntry;
}

export interface WebDavCandidateOutcome {
  videos: WebDavVideoCandidate[];
  subtitles: WebDavSubtitleCandidate[];
  unavailableMediaSourceIds: string[];
  unavailableTextSourceIds: string[];
}
