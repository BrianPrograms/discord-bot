const DEFAULT_MODEL = 'gpt-6.2-sol';

function getModel(env = process.env) {
  return env.OPENAI_MODEL?.trim() || DEFAULT_MODEL;
}

module.exports = { DEFAULT_MODEL, getModel };
