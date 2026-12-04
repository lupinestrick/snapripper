import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ClusterGranularity } from "../src/types/ai";
import type { SideberyTab, TabTreeNode } from "../src/types/sidebery";
import { buildTabTree, parseSnapshot } from "../src/services/snapshotParser";
import { clusterSnapshotTabs, localMicroClusters } from "../src/services/tabClusterEngine";

// Shuffle only root units within each panel; descendants retain their exact data and order.
function permute(tabs: SideberyTab[], seed: number) {
  const roots = buildTabTree(tabs);
  const panels = new Map<string, TabTreeNode[]>();
  for (const root of roots) {
    const list = panels.get(root.tab.panelId) || [];
    list.push(root); panels.set(root.tab.panelId, list);
  }
  for (const list of panels.values()) for (let i = list.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(seed / 2 ** 32 * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  const result: SideberyTab[] = [];
  function visit(n: TabTreeNode) { result.push(n.tab); n.children.forEach(visit); }
  roots.forEach(root => visit(panels.get(root.tab.panelId)!.pop()!));
  return result;
}

function membership(tabs: SideberyTab[], granularity: ClusterGranularity) {
  const owners = new Map<string, number>();
  for (const [i, cluster] of localMicroClusters(clusterSnapshotTabs(tabs, undefined, granularity)).entries()) {
    for (const id of cluster.tabIds) { assert.ok(!owners.has(id), "duplicate member"); owners.set(id, i); }
  }
  return owners;
}

// Pairwise Jaccard without enumerating all O(n²) page pairs.
function pairCount(keys: Iterable<string | number>) {
  const counts = new Map<string | number, number>();
  let pairs = 0;
  for (const key of keys) { const n = counts.get(key) || 0; pairs += n; counts.set(key, n + 1); }
  return pairs;
}
export function measure(tabs: SideberyTab[], granularity: ClusterGranularity, labels: [string,string,boolean][] = []) {
  const base = membership(tabs, granularity);
  let minPairJaccard = 1, labelFailures = 0;
  for (const seed of [1, 7, 17, 42, 7919]) {
    const other = membership(permute(tabs, seed), granularity);
    assert.equal(other.size, base.size);
    const intersections: string[] = [];
    for (const [id, a] of base) { assert.ok(other.has(id)); intersections.push(`${a}:${other.get(id)}`); }
    const overlap = pairCount(intersections);
    const union = pairCount(base.values()) + pairCount(other.values()) - overlap;
    minPairJaccard = Math.min(minPairJaccard, union ? overlap / union : 1);
    for (const [a,b,same] of labels) {
      assert.ok(other.has(a) && other.has(b));
      if ((other.get(a) === other.get(b)) !== same) labelFailures++;
    }
  }
  return { granularity, pages: base.size, permutations: 5, minPairJaccard: +minPairJaccard.toFixed(6), labelChecks: labels.length * 5, labelFailures: labels.length ? labelFailures : null };
}
export const exampleTabs = ["orchid greenhouse", "orchid nebula", "nebula galaxy", "compiler syntax", "compiler syntax"].map((title,i) => ({
  id: String(i), panelId: "main", parentId: -1, title, url: `https://site${i}.test` }));
export const examples: [string,string,boolean][] = [["0","2",false],["3","4",true]];
if (require.main === module) {
  const args = process.argv.slice(2);
  const labelArg = args.find(arg => arg.startsWith('--pairs='));
  // Optional JSON keyed by window ID; each entry is [tabIdA, tabIdB, shouldBeTogether].
  const labelled = labelArg ? JSON.parse(readFileSync(labelArg.slice(8), 'utf8')) : {};
  const files = args.filter(arg => arg !== labelArg);
  if (labelArg && files.length !== 1) throw new Error('带标注时请只指定一份快照');
  const show = (tabs: SideberyTab[], pairs: typeof examples) => console.table(
    (['coarse','balanced','fine'] as const).map(g => measure(tabs, g, pairs)));
  console.log('Synthetic labelled fixture'); show(exampleTabs, examples);
  files.forEach((file,index) => Object.entries(parseSnapshot(readFileSync(file, 'utf8')).snapshot.windows).forEach(([id,w],i) => {
    console.log('Snapshot', index + 1, 'window', i + 1); show(w.tabs, labelled[id] || []);
  }));
}
