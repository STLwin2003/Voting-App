export interface RoundTwoSession {
  id: string;
  name: string;
  eventId: string;
  eventName: string;
  deadlineAt: string;
}

export interface RoundTwoFinalist {
  contestantId: string;
  bibNumber: string;
  name: string;
  category: "KING" | "QUEEN";
}

export interface RoundTwoFinalistGroup {
  major: { id: string; name: string };
  candidates: RoundTwoFinalist[];
}

export interface RoundTwoBallotReceipt {
  sessionId: string;
  acceptedAt: string;
}
