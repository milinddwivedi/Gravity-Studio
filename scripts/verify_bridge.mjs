import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { OpencodeBridge } = require('../electron/opencodeBridge.cjs');
const { StudioStore } = require('../electron/store.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');

async function main() {
  console.log('1. Checking StudioStore & Skills...');
  const store = new StudioStore();
  const skills = store.listSkills(appRoot);
  console.log(`   Loaded ${skills.length} starter skills:`, skills.map((s) => s.slug).join(', '));

  console.log('2. Starting OpenCode v2.5.1 Bridge...');
  const bridge = new OpencodeBridge({ cwd: appRoot });
  try {
    const started = await bridge.start();
    console.log(`   Engine ready: v${started.version} on port ${started.port}`);

    const status = await bridge.getStatus();
    console.log(`   Ollama online: ${status.ollama.ok} (${status.ollama.models.join(', ')})`);

    const models = await bridge.listModels(appRoot);
    console.log(`   Available models: ${models.models.length}`);
    if (models.models.length < 13) {
      throw new Error(`Expected >= 13 models, got ${models.models.length}`);
    }

    const session = await bridge.createSession({
      title: 'Bridge Verification Test',
      directory: appRoot,
      model: 'opencode/deepseek-v4.1-flash-free'
    });
    console.log(`   Created session: ${session.id}`);

    console.log('3. Testing Free Cloud Model (opencode/deepseek-v4.1-flash-free)...');
    const cloudRes = await bridge.sendPromptAndWait({
      sessionID: session.id,
      text: 'Reply with ONLY the exact word BRIDGE_CLOUD_OK',
      model: 'opencode/deepseek-v4.1-flash-free',
      autoFailover: true
    });
    const cloudText = (cloudRes.assistant?.content || [])
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join(' ')
      .trim();
    console.log(`   Cloud reply (${cloudRes.model.providerID}/${cloudRes.model.id}): ${cloudText}`);
    if (!cloudRes.ok || !cloudText.includes('BRIDGE_CLOUD_OK')) {
      throw new Error('Cloud model verification failed: ' + cloudText);
    }

    console.log('4. Testing Offline GPU Model (ollama/qwen2.5-coder:3b)...');
    const localRes = await bridge.sendPromptAndWait({
      sessionID: session.id,
      text: 'Reply with ONLY the exact word BRIDGE_LOCAL_OK',
      model: 'ollama/qwen2.5-coder:3b',
      autoFailover: false
    });
    const localText = (localRes.assistant?.content || [])
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join(' ')
      .trim();
    console.log(`   Local reply: ${localText}`);
    if (!localRes.ok || !localText.includes('BRIDGE_LOCAL_OK')) {
      throw new Error('Local model verification failed: ' + localText);
    }

    await bridge.deleteSession(session.id).catch(() => {});
    console.log('ALL BRIDGE CHECKS PASSED!');
  } finally {
    bridge.stop();
  }
}

main().catch((err) => {
  console.error('BRIDGE VERIFICATION FAILED:', err);
  process.exit(1);
});
