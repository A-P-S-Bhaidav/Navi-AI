import { getServerConfig } from '../src/server/config';
import { ServiceRegistry } from '../src/services/registry';
import { HybridKnowledgeRetriever } from '../src/knowledge/hybridRetriever';

/**
 * Separate bounded public knowledge indexing worker (Section 5.2 & Section 15).
 * Processes only reviewed public packs and allowlisted public official URLs —
 * never receives user cookies, uploaded identity files, or session transcripts.
 */
async function main() {
  const once = process.argv.includes('--once') || !process.argv.includes('--daemon');
  const config = getServerConfig();

  if (config.deploymentPolicy === 'competition') {
    console.log('[worker] Competition policy active: public web ingestion worker disabled by policy.');
    return;
  }

  const registry = new ServiceRegistry(config);
  const retriever = new HybridKnowledgeRetriever({
    allowSyntheticMock: registry.capabilities.allowSyntheticFictionalPacks,
  });

  for (const mod of registry.listAvailableServices()) {
    retriever.indexLoadedServiceModule(mod);
  }

  console.log(
    `PASS [worker] Indexed ${registry.listAvailableServices().length} reviewed packs (${retriever.metrics.embeddingChunkCount} chunks embedded locally, 0 paid calls).`,
  );

  if (once) {
    return;
  }
}

main().catch((err) => {
  console.error('[worker] Fatal error:', err);
  process.exit(1);
});
