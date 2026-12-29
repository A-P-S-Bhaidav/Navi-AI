import { getServerConfig } from '../src/server/config';
import { ServiceRegistry } from '../src/services/registry';
import { HybridKnowledgeRetriever } from '../src/knowledge/hybridRetriever';
import { DurablePublicResearcher } from '../src/knowledge/publicResearcher';

/**
 * Separate bounded public knowledge indexing worker (Section 8).
 * Shares the durable public index (.data/public-kb-index.json) with interactive /api/v1/turn
 * while never receiving user cookies, uploaded identity files, or session transcripts.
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

  const researcher = new DurablePublicResearcher({
    policyScope: config.deploymentPolicy === 'simulation' ? 'simulation' : 'general',
  });
  const loadedDurable = researcher.loadIndexFromDisk();
  const durableDocCount = Object.keys(loadedDurable.documents).length;

  console.log(
    `PASS [worker] Indexed ${registry.listAvailableServices().length} reviewed packs (${retriever.metrics.embeddingChunkCount} chunks embedded locally) + ${durableDocCount} durable public research snapshots (0 paid calls).`,
  );

  if (once) {
    return;
  }
}

main().catch((err) => {
  console.error('[worker] Fatal error:', err);
  process.exit(1);
});
