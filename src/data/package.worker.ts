import { zipSync } from 'fflate';
import { groupEpisodes, serializeMultiEpisodeDatasetZip } from './exporters';
self.onmessage = ({ data }) => {
  try {
    const sets = groupEpisodes(data);
    const bytes =
      sets.length === 1
        ? serializeMultiEpisodeDatasetZip(data)
        : zipSync(
            Object.fromEntries(
              sets.map((episodes, index) => {
                const m = episodes[0].meta;
                return [
                  'group-' + index + '-' + m.sceneId + '-' + m.dof + 'dof-' + m.targetHz + 'hz.zip',
                  serializeMultiEpisodeDatasetZip(episodes),
                ];
              }),
            ),
            { level: 0 },
          );
    (self as unknown as Worker).postMessage(bytes.buffer, [bytes.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
