for (const name of ['electron', 'electron-builder']) {
  const response = await fetch(`https://registry.npmjs.org/${name}/latest`, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Could not read ${name} release metadata.`);
  const release = await response.json();
  console.log(`${name}: ${release.version}`);
}
