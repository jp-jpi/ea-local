import { OpenAIProvider } from '../lib/openai.mjs';
try {
  const provider = new OpenAIProvider();
  const metadata = await provider.metadata();
  const keys = await provider.keys('connectivity-check');
  console.log(JSON.stringify({ discovery: 'PASS', issuer: metadata.issuer, signingKeys: keys.length, modelAuthentication: 'NOT TESTED', modelInference: 'NOT TESTED', note: 'Public endpoints only. No credentials or AI usage.' }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
