export function isAgentSignInLogin(): boolean;
export function requireAgentSignInLogin(): Promise<{
  uid: number;
  temporaryRoot: string;
}>;
