const path = require('node:path');
function candidatePolicy(metadata, appData, documents) {
  const enabled = metadata.studioCandidate === true;
  return { enabled,
    profile: enabled ? path.join(appData, 'Manim-Studio-Unified-Candidate') : null,
    projects: path.join(documents, enabled ? 'Manim Studio Candidate Projects' : 'Manim Studio Projects'),
  };
}
module.exports = { candidatePolicy };
