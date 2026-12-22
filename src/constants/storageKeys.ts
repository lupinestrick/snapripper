/**
 * Single registry of every browser storage key SnapRipper reads or writes.
 * COR(81): cache clearing and persistence code must not drift on raw key
 * strings; import from here instead of inlining literals.
 */
export const SNAPSHOT_STORAGE_KEY = "snapripper-snapshot-storage";
export const CONFIG_STORAGE_KEY = "snapripper_config_storage_v9";
export const RULE_CHAT_SESSIONS_STORAGE_KEY = "snapripper_rule_chat_sessions_v1";
export const SESSION_MODELS_CACHE_KEY = "snapripper-add-provider-models-cache";
