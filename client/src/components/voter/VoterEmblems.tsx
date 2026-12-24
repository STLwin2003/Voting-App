export function CrownEmblem() {
  return (
    <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-[#0E172A] border-2 border-[#D4B87A]/70 shadow-sm flex items-center justify-center mx-auto">
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          d="M4.5 16.5L3.5 8.5L8.2 12L12 6.8L15.8 12L20.5 8.5L19.5 16.5H4.5Z"
          stroke="#C8A96A"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path
          d="M5 19.5H19"
          stroke="#C8A96A"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <circle cx="12" cy="4.2" r="1.2" fill="#C8A96A" />
        <circle cx="3.5" cy="7.2" r="1" fill="#C8A96A" />
        <circle cx="20.5" cy="7.2" r="1" fill="#C8A96A" />
      </svg>
    </div>
  );
}

export function ResetLockEmblem() {
  return (
    <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-[#0E172A] border-2 border-[#D4B87A]/70 shadow-sm flex items-center justify-center mx-auto">
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          d="M4.5 13A7.5 7.5 0 1 0 6.6 6.8L4.5 8.8"
          stroke="#C8A96A"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M4.5 5.2V8.8H8.1"
          stroke="#C8A96A"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect
          x="9.25"
          y="11.75"
          width="5.5"
          height="4.4"
          rx="1.1"
          fill="#C8A96A"
        />
        <path
          d="M10.4 11.75V10.45A1.6 1.6 0 0 1 13.6 10.45V11.75"
          stroke="#C8A96A"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

export function KeyEmblem() {
  return (
    <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-[#0E172A] border-2 border-[#D4B87A]/70 shadow-sm flex items-center justify-center mx-auto">
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <circle cx="8" cy="12" r="3.25" stroke="#C8A96A" strokeWidth="1.9" />
        <path
          d="M11.25 12H20"
          stroke="#C8A96A"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        <path
          d="M16 12V15"
          stroke="#C8A96A"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        <path
          d="M19 12V14.5"
          stroke="#C8A96A"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

export function KingAvatarIcon({ selected }: { selected: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="8.25"
        stroke={selected ? "#C8A96A" : "#0F172A"}
        strokeWidth="1.75"
      />
      <path
        d="M5.5 9.5C7.2 7.4 9.5 6.3 12 6.3C14.5 6.3 16.8 7.4 18.5 9.5"
        stroke={selected ? "#C8A96A" : "#0F172A"}
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M8.5 7.2C9.6 8.3 11 8.8 12.6 8.5"
        stroke={selected ? "#C8A96A" : "#0F172A"}
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="9.6" cy="12.4" r="1" fill={selected ? "#C8A96A" : "#0F172A"} />
      <circle cx="14.4" cy="12.4" r="1" fill={selected ? "#C8A96A" : "#0F172A"} />
    </svg>
  );
}

export function QueenAvatarIcon({ selected }: { selected: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="6.2"
        stroke={selected ? "#0E172A" : "#5C4110"}
        strokeWidth="1.7"
      />
      <path
        d="M5.8 12.5C5.8 7.5 8.4 5 12 5C15.6 5 18.2 7.5 18.2 12.5C18.2 15.2 19 16.8 19.5 17.5H4.5C5 16.8 5.8 15.2 5.8 12.5Z"
        stroke={selected ? "#0E172A" : "#5C4110"}
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M7.5 9.2C9.5 9.2 10.8 8.2 12 6.8C13.2 8.2 14.5 9.2 16.5 9.2"
        stroke={selected ? "#0E172A" : "#5C4110"}
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="10" cy="12.6" r="0.95" fill={selected ? "#0E172A" : "#5C4110"} />
      <circle cx="14" cy="12.6" r="0.95" fill={selected ? "#0E172A" : "#5C4110"} />
    </svg>
  );
}

export function KingAvatarBadge() {
  return (
    <div className="w-11 h-11 rounded-full bg-[#0E172A] border-[1.5px] border-[#C8A96A] flex items-center justify-center shrink-0">
      <KingAvatarIcon selected />
    </div>
  );
}

export function QueenAvatarBadge() {
  return (
    <div className="w-11 h-11 rounded-full bg-[#FBF1DC] border-[1.5px] border-[#D4B87A] flex items-center justify-center shrink-0">
      <QueenAvatarIcon selected={false} />
    </div>
  );
}
