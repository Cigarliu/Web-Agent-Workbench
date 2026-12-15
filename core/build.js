export const version = '0.12.5'
export const unkernelCommit = '294f21348e98458a950cb2638f836e27114c7e22'
export const kernelHash = '4e1b620b0d55014098437619847a5771f900851ca80493a6a1df0cb4f87fff19'
export const agentHash = '10cf0a0071b94673cf24c91b3188f1e1ec1790e802aabfcfeb75f5a2a8c48771'
export const imageHash = 'c5e234f9682fa68e8de4c3a6741e2a9d585d7b73ec42a61242237f13727e10c9'
const runtime = [unkernelCommit, kernelHash, agentHash, imageHash, 'p9-v1', '1x288'].join('/')
export const buildId = 'snapshot-v2/' + runtime
// A binary change permits a file-only migration, never a RAM resume.
const oldRuntime = runtime.replace(
  agentHash,
  '7cee09c9d796b4dc1efe17b16042cc72cf72752735817f0b162249b15d04c64e',
)
export const previousBuildId = '0.9.0/' + oldRuntime
export const priorManifestId = 'snapshot-v2/' + oldRuntime
export const priorAgentBuildId =
  'snapshot-v2/' +
  runtime.replace(agentHash, '069ae32758f4a0831048f672d862f014e15942de579d558ae05852d9df0170e3')
