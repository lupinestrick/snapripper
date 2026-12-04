import { runClusterIntegrityTests } from "./clusterIntegrity.test";
import { runSnapshotParserTests } from "./snapshotParser.test";
import { runTreeOperationsTests } from "./treeOperations.test";
import { runDomainMergeTests } from "./domainMergeEngine.test";
import { runAIRestructureTests } from "./aiRestructure.test";
import { runDiffEngineTests } from "./diffEngine.test";
import { runClusterRefineTests } from "./clusterRefine.test";
import { runSchemeQualityTests } from "./schemeQuality.test";
import { runRuleReliabilityTests } from "./ruleReliability.test";
import { runAiPromptPolicyTests } from "./aiPromptPolicy.test";
import { runAiTaggingTests } from "./aiTagging.test";

console.log("==========================================");
console.log("   SnapRipper Automated Test Suite");
console.log("==========================================\n");

const p1 = runSnapshotParserTests();
const p2 = runTreeOperationsTests();
const p3 = runDomainMergeTests();
const p4 = runAIRestructureTests();
const p5 = runDiffEngineTests();
runClusterRefineTests();
runClusterIntegrityTests();
runSchemeQualityTests();
const p6 = runAiTaggingTests();

runAiPromptPolicyTests().then(() => runRuleReliabilityTests()).then(() => {
  if (p1 && p2 && p3 && p4.failed === 0 && p5 && p6) {
    console.log("\n🎉 ALL TESTS PASSED SUCCESSFULLY!");
    process.exit(0);
  } else {
    console.error("\n❌ SOME TESTS FAILED!");
    process.exit(1);
  }
}).catch((error) => {
  console.error(error);
  process.exit(1);
});
