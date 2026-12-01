/// <reference types="vite/client" />
import type { PetApi } from '../shared/types.js';

declare global {
  interface Window {
    pet: PetApi;
  }
}
