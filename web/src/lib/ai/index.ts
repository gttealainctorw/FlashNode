/**
 * Public API of lib/ai. The Anthropic adapter (and the SDK) is NOT re-exported here: it is loaded lazily by `chat()`.
 */
export * from './types';
export * from './errors';
export { PROVIDERS, getProvider, isProviderId, isLocalUrl, resolveModel, connectHosts, providersForPicker } from './providers';
export type { ProviderInfo, ModelInfo, Cors, Protocol, JsonMode, PriceKind } from './providers';
export { chat, bindChat, testConnection, listModels, describeDestination, describeFailure, DEFAULT_RELAY_URL, DEFAULT_FREE_URL } from './client';
export type { TestResult } from './client';
export { KeyStore, MemoryKeyStorage, IndexedDbKeyStorage, KeyStoreError, getKeyStore, maskKey, GITHUB_SLOT } from './keystore';
export type { KeySlot, KeyStorage, Cipher } from './keystore';
export { Redactor, secretsFromConfig, fieldPlaceholder, findPlaceholders, looksSecretName, placeholderName, placeholderToken } from './redact';
export type { SecretInput } from './redact';
export { validate, assertValid, formatIssues, S, schemaInstruction } from './schema';
export { extractJson, stripThinking } from './json';
export { SseParser, readSse } from './sse';
export { newPromptEnv, untrusted, systemPrompt, selectRepoContext, renderContext, injectionSuspicions, injectionWarning, estimateTokens } from './prompt';
export { createFakeProvider } from './fakeProvider';
export type { FakeProvider, FakeReply, FakeOptions } from './fakeProvider';
export { createTaskContext, runStructured, applyHunks, renderUnifiedDiff } from './tasks/common';
export type { TaskContext, TaskContextOptions, TaskMeta, Hunk, TextFile } from './tasks/common';
export { scanPins, collectPinIssues } from './tasks/pins';
export { basicPinValidator } from './tasks/basicPins';
export type { PinValidator, PinCheck, PinIssue, PinLevel } from './tasks/pins';
export { parseTraceback, lintPython } from './tasks/python';
export { analyzeRepo } from './tasks/analyzeRepo';
export type { AnalyzeRepoResult, DeterministicFindings } from './tasks/analyzeRepo';
export { adaptPins } from './tasks/adaptPins';
export type { AdaptPinsInput, AdaptPinsResult } from './tasks/adaptPins';
export { generateMicroPython } from './tasks/generateMicroPython';
export type { GenerateInput, GenerateMicroPythonResult, GenerateConstraints } from './tasks/generateMicroPython';
export { fixFromTraceback, FixController, applyFix, MAX_FIX_ITERATIONS } from './tasks/fixFromTraceback';
export type { FixProposal, FixControllerOptions, FixLoopResult, RunResult } from './tasks/fixFromTraceback';
export { classifySerialLog, explainSerialError, serialErrorDictionary } from './tasks/serialErrors';
export type { SerialAnalysis, SerialDiagnosis, ExplainResult } from './tasks/serialErrors';
export { convertArduinoToMicroPython, analyzeSketch } from './tasks/convertArduino';
export type { ConvertInput, ConvertResult } from './tasks/convertArduino';
export { identifyBoardFromPhoto } from './tasks/identifyBoard';
export type { IdentifyBoardResult, BoardCandidate } from './tasks/identifyBoard';
