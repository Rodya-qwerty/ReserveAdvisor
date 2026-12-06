'use strict';

const fixed = new URL('https://api.openai.com/v1/responses');

function settings(env = process.env) {
  const provider = (env.RA_AI_PROVIDER || 'local').toLowerCase();
  if (!['openai', 'ollama', 'local'].includes(provider)) throw new Error('RA_AI_PROVIDER должен быть local, openai или ollama.');
  if (provider === 'openai' && !env.OPENAI_API_KEY) throw new Error('Для OpenAI укажите OPENAI_API_KEY.');
  const model = env.RA_AI_MODEL || (provider === 'openai' ? 'gpt-5-mini' : provider === 'ollama' ? 'qwen2.5:3b' : '');
  let url = fixed.href;
  if (provider === 'ollama') {
    const base = new URL(env.RA_OLLAMA_URL || 'http://127.0.0.1:11434');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) || !['http:', 'https:'].includes(base.protocol) || base.username || base.password)
      throw new Error('Ollama должен быть доступен по локальному адресу.');
    url = new URL('/api/chat', base).href;
  }
  return { provider, model, url, key: env.OPENAI_API_KEY };
}

function gateway(config, transport = fetch) {
  let inFlight = 0;
  const status = { provider: config.provider, model: config.model, generative: config.provider !== 'local' };
  async function ask(instructions, input) {
    if (!status.generative || inFlight >= 3) return null;
    inFlight++;
    try {
      const headers = { 'Content-Type': 'application/json' };
      let body;
      if (config.provider === 'openai') {
        headers.Authorization = `Bearer ${config.key}`;
        body = { model: config.model, input, instructions, store: false, max_output_tokens: 650 };
        if (/^gpt-5(?:[.-]|$)/.test(config.model)) body.reasoning = { effort: 'minimal' };
      } else {
        body = { model: config.model, stream: false, messages: [{ role: 'system', content: instructions }, { role: 'user', content: input }],
          options: { temperature: 0.15, num_predict: 360 } };
      }
      const response = await transport(config.url, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(9_000) });
      if (!response.ok) return null;
      const result = await response.json();
      const text = config.provider === 'openai'
        ? result.output?.flatMap(item => item.content || []).filter(item => item.type === 'output_text').map(item => item.text).join('\n')
        : result.message?.content;
      return typeof text === 'string' && text.trim() ? text.trim().slice(0, 4000) : null;
    } catch {
      return null;
    } finally {
      inFlight--;
    }
  }
  return { status, ask };
}

module.exports = { settings, gateway };
