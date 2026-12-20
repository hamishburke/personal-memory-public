import { FactService } from '../core/fact-service.ts';
import { CaptureStore } from '../storage/captures.ts';
import { FactLog } from '../storage/fact-log.ts';
import { FsBlobStore } from '../storage/fs-blob.ts';
import { LogFoldIndex } from '../storage/log-fold-index.ts';
import { RawStore } from '../storage/raw.ts';
import { SeriesStore } from '../storage/series.ts';

export function localDeps(root: string) {
  const blobs = new FsBlobStore(root);
  const log = new FactLog(blobs);
  return {
    blobs,
    raw: new RawStore(blobs),
    series: new SeriesStore(blobs),
    captures: new CaptureStore(blobs),
    facts: new FactService(log, new LogFoldIndex(log)),
  };
}
