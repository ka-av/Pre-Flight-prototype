import type { Language } from '../engine/types';
import nodeAmbiguousFixed from './node/ambiguous-fixed.txt?raw';
import nodeAmbiguous from './node/ambiguous.txt?raw';
import nodeFreeItem from './node/free-item.txt?raw';
import nodeSafe from './node/safe.txt?raw';
import nodeSkippedHmac from './node/skipped-hmac.txt?raw';
import pyAmbiguousFixed from './python/ambiguous-fixed.txt?raw';
import pyAmbiguous from './python/ambiguous.txt?raw';
import pyFreeItem from './python/free-item.txt?raw';
import pySafe from './python/safe.txt?raw';
import pySkippedHmac from './python/skipped-hmac.txt?raw';

export interface Preset {
  id: string;
  label: string;
  code: Record<Language, string>;
  /** Reviewed patch for the unedited preset. */
  patched?: Record<Language, string>;
}

export const PRESETS: Preset[] = [
  {
    id: 'free-item',
    label: 'Free-Item & Double-Fulfillment Bug',
    code: { node: nodeFreeItem, python: pyFreeItem },
    patched: { node: nodeSafe, python: pySafe },
  },
  {
    id: 'skipped-hmac',
    label: 'Skipped HMAC & Hardcoded Test Key',
    code: { node: nodeSkippedHmac, python: pySkippedHmac },
    patched: { node: nodeSafe, python: pySafe },
  },
  {
    id: 'ambiguous',
    label: 'Ambiguous / Partial Snippet',
    code: { node: nodeAmbiguous, python: pyAmbiguous },
    patched: { node: nodeAmbiguousFixed, python: pyAmbiguousFixed },
  },
  {
    id: 'safe',
    label: 'Production-Safe Integration',
    code: { node: nodeSafe, python: pySafe },
  },
];
