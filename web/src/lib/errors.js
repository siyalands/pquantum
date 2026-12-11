// Turns wallet, RPC and contract errors into one plain sentence. Contract error names are from SPEC 17.
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from 'viem';
const CONTRACT = {
    NotStarted: 'Minting has not started yet.',
    OneMintPerBlock: 'Someone else minted in this block. Your solution is kept; try again in a few seconds.',
    WrongPayment: 'The price changed (a new epoch started). Your solution is kept; try again with the new price.',
    BadLevel: 'This level is outside 40–256 bits.',
    LevelTooLow: 'The required level is above this lock right now. It is kept and becomes valid as the level falls.',
    SerialUsed: 'This lock was already minted from this address.',
    BadCurve: 'The contract rejected the curve for this lock (BadCurve).',
    BadOrder: 'The contract rejected the lock (BadOrder). It is bound to a different address or chain.',
    BadSolution: 'The contract rejected the solution (BadSolution).',
    NoSuchToken: 'This NFT does not exist or was burned.',
    RevealTooEarly: 'Too early to reveal: the reveal needs the hash of the block after the mint block.',
    AlreadyRevealed: 'Already revealed.',
    HashUnavailable: 'The block hash needed for the reveal cannot be read right now.',
    NotOwnerOrApproved: 'Only the owner (or an approved address) can do this.',
    NotOwnerNorApproved: 'Only the owner (or an approved address) can do this.',
    NothingToClaim: 'Nothing to claim.',
    NoNextMintYet: 'An NFT can be burned only after a later NFT has been minted.',
    TooFresh: 'An NFT can be burned 10 min after its mint at the earliest.',
    TransferFailed: 'The ETH transfer failed.',
    Reentrancy: 'Rejected by the reentrancy guard.',
    TradingClosed: 'The pool opens once 1,016 NFTs exist.',
    AlreadyLaunched: 'The pool is already open.',
    NothingToLaunch: 'The launch reserve is empty.',
    NothingDue: 'Nothing is due.',
};
export function errorName(e) {
    if (e instanceof BaseError) {
        const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
        if (r instanceof ContractFunctionRevertedError)
            return r.data?.errorName ?? r.reason ?? null;
    }
    return null;
}
export function isUserRejection(e) {
    if (e instanceof BaseError)
        return !!e.walk((x) => x instanceof UserRejectedRequestError || x?.code === 4001);
    return e?.code === 4001;
}
export function explainError(e) {
    if (!e)
        return '';
    if (isUserRejection(e))
        return 'You rejected the request in your wallet. Nothing was sent.';
    const name = errorName(e);
    if (name && CONTRACT[name])
        return CONTRACT[name];
    if (name)
        return `The contract refused: ${name}.`;
    if (e instanceof BaseError) {
        const msg = e.shortMessage || e.message;
        if (/insufficient funds/i.test(msg))
            return 'Not enough ETH in this account for the value plus gas.';
        if (/HTTP request failed|every RPC endpoint|fetch failed|Failed to fetch|timed out|took too long/i.test(msg))
            return 'No RPC endpoint answered. The site keeps retrying them in turn; check your connection.';
        if (/chain mismatch|does not match the target chain/i.test(msg))
            return 'Your wallet is on another network.';
        return msg;
    }
    return e instanceof Error ? e.message : String(e);
}
