import { runClusterIntegrityTests } from "./clusterIntegrity.test";
import { runSnapshotParserTests } from "./snapshotParser.test";
import { runTreeOperationsTests } from "./treeOperations.test";
import { runDomainMergeTests } from "./domainMergeEngine.test";
import { runAIRestructureTests } from "./aiRestructure.test";
import { runDiffEngineTests } from "./diffEngine.test";
import { runArchitectContextPackTests } from "./architectContextPack.test";
import { runOverviewAiAnalysisTests } from "./overviewAiAnalysis.test";
import { runTabSearchTests } from "./tabSearch.test";
import { runClusterRefineTests, runClusterRefineStreamingTests } from "./clusterRefine.test";
import { runSchemeQualityTests } from "./schemeQuality.test";
import { runAiArchitectIntentTests } from "./aiArchitectIntent.test";
import { runRuleReliabilityTests } from "./ruleReliability.test";
import { runRuleEligibilityTests } from "./ruleEligibility.test";
import { runRuleSplitCommitTests } from "./ruleSplitCommit.test";
import { runRuleChatTests } from "./ruleChat.test";
import { runAiPromptPolicyTests } from "./aiPromptPolicy.test";
import { runAiTaggingTests, runAiTaggingVerificationLoopTest } from "./aiTagging.test";
import { runConfigBackupTests } from "./configBackup.test";
import { runConfigBackupImportTests } from "./configBackupImport.test";
import { runCredentialBackupTests } from "./credentialBackup.test";
import { runSnapshotDataBackupTests } from "./snapshotDataBackup.test";
import { runSnapshotDataServiceTests } from "./snapshotDataService.test";
import { runAiProxyResponseCapTests } from "./aiProxyResponseCap.test";
import { runConfigStoreSettingsTests } from "./configStoreSettings.test";
import { runProcessPageTests } from "./processPage.test";
import { runAiArchitectPageTests } from "./aiArchitectPage.test";
import { runWorkbenchTreeTests } from "./workbenchTree.test";
import { runBoardColumnsTests } from "./boardColumns.test";
import { runSnapshotStoreTests } from "./snapshotStore.test";
import { runThemeContrastTests } from "./themeContrast.test";
import { runDialogLayoutTests } from "./dialogLayout.test";
import { runA11yTests } from "./a11y.test";
import { runSettingsFeedbackTests } from "./settingsFeedback.test";
import { runRuleCoreP2Tests } from "./ruleCoreP2.test";
import { runStateConfigBackupTests } from "./stateConfigBackup.test";
import { runRulesUiP2Tests } from "./rulesUiP2.test";
import { runAiServicesP2Tests } from "./aiServicesP2.test";
import { runWorkbenchProcessP2Tests } from "./workbenchProcessP2.test";
import { runRulesP3Tests } from "./rulesP3.test";
import { runAiServicesArchitectP3Tests } from "./aiServicesArchitectP3.test";
import { runProcessClusteringDiffP3Tests } from "./processClusteringDiffP3.test";

console.log("==========================================");
console.log("   SnapRipper Automated Test Suite");
console.log("==========================================\n");

const p1 = runSnapshotParserTests();
const p2 = runTreeOperationsTests();
const p3 = runDomainMergeTests();
const p4 = runAIRestructureTests();
const p5 = runDiffEngineTests();
runClusterRefineTests();
runArchitectContextPackTests();
runClusterIntegrityTests();
runProcessPageTests();
runSchemeQualityTests();
runAiArchitectIntentTests();
const p6 = runAiTaggingTests();
const p7 = runConfigBackupTests();
const p8 = runConfigBackupImportTests();
const p9 = runSnapshotDataBackupTests();
const p14 = runWorkbenchTreeTests();
const p31 = runBoardColumnsTests();
const p19 = runThemeContrastTests();
const p20 = runDialogLayoutTests();
const p21 = runA11yTests();
const p22 = runSnapshotDataServiceTests();
const p23 = runRulesUiP2Tests();
const p25 = runRuleCoreP2Tests();
const p27 = runWorkbenchProcessP2Tests();
const p28 = runSettingsFeedbackTests();
const p30 = runProcessClusteringDiffP3Tests();
const p33 = runTabSearchTests();

let p10 = false;
let p11 = false;
let p12 = false;
let p13 = false;
let p15 = false;
let p16 = false;
let p17 = false;
let p18 = false;
let p24 = false;
let p26 = false;
let p29 = false;
let p32 = false;
runAiPromptPolicyTests()
  .then(() => runOverviewAiAnalysisTests())
  .then((ok) => { p32 = ok; })
  .then(() => runClusterRefineStreamingTests())
  .then(() => runAiTaggingVerificationLoopTest())
  .then((ok) => { p11 = ok; })
  .then(() => runRuleReliabilityTests())
  .then(() => { p12 = runRuleEligibilityTests(); })
  .then(() => { p13 = runRuleSplitCommitTests(); })
  .then(() => { runRuleChatTests(); })
  .then(() => runCredentialBackupTests())
  .then((ok) => { p10 = ok; })
  .then(() => runConfigStoreSettingsTests())
  .then((ok) => { p16 = ok; })
  .then(() => runSnapshotStoreTests())
  .then((ok) => {
    p15 = ok;
    return runAiProxyResponseCapTests();
  })
  .then((ok) => {
    p17 = ok;
  })
  .then(() => runAiArchitectPageTests())
  .then((ok) => {
    p18 = ok;
    return runAiServicesP2Tests();
  })
  .then((ok) => {
    p24 = ok;
    return runAiServicesArchitectP3Tests();
  })
  .then((ok) => {
    p29 = ok;
    return runStateConfigBackupTests();
  })
  .then((ok) => {
    p26 = ok;
    if (p1 && p2 && p3 && p4.failed === 0 && p5 && p6 && p7 && p8 && p9 && p10 && p11 && p12 && p13 && p14 && p15 && p16 && p17 && p18 && p19 && p20 && p21 && p22 && p23 && p24 && p25 && p26 && p27 && p28 && p29 && p30 && p31 && p32 && p33) {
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
