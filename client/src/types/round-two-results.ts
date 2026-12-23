export type RoundTwoResultStatus="PENDING"|"READY"|"TIED"|"NO_VOTES"|"CONFIRMED";
export interface RoundTwoResultCandidate {contestantId:string;bibNumber:string;name:string;majorId:string;majorName:string;sourceRoundOneSessionId:string;confirmedWinnerId:string;voteCount:number}
export interface RoundTwoResultScope {category:"KING"|"QUEEN";status:RoundTwoResultStatus;updatedAt:string|null;confirmedContestantId:string|null;confirmedBy:string|null;confirmedAt:string|null;candidates:RoundTwoResultCandidate[]}
export interface RoundTwoResults {session:{id:string;type:"ROUND_2";status:string;eventId:string;eventName:string;name:string;completedAt:string|null;sourceId:string|null};results:RoundTwoResultScope[]}
