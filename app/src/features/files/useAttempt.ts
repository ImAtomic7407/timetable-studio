import { useRef } from "react";
import { newItemId } from "../../native/queue";
import { nextAttempt, type Attempt } from "./picked";

/**
 * One key per try of a post. Ask with a description of the form (`attemptSignature`): the same form gives
 * the same key, so sending it again after a lost reply is the same post; any change gives a new key.
 */
export function useAttempt(): (signature: string) => string {
  const last = useRef<Attempt | null>(null);
  return (signature) => {
    last.current = nextAttempt(last.current, signature, newItemId);
    return last.current.key;
  };
}
