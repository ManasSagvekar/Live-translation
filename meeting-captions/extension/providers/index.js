import { GladiaProvider } from "./gladia.js";
import { DeepgramProvider } from "./deepgram.js";

// To add a provider: implement the contract in provider.js and list it here.
export const PROVIDERS = {
  gladia: GladiaProvider,
  deepgram: DeepgramProvider,
};
