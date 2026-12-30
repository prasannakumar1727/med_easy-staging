function hash(value: string) {
  let result = 0;
  for (let index = 0; index < value.length; index += 1) {
    result = (result * 31 + value.charCodeAt(index)) >>> 0;
  }
  return result;
}

export function MedicineImage({ name, className = '' }: { name: string; className?: string }) {
  const hue = hash(name) % 360;
  const palette = {
    panel: `hsl(${hue} 52% 96%)`,
    accent: `hsl(${hue} 48% 34%)`,
    soft: `hsl(${hue} 68% 84%)`,
  };
  const shape = /cream|gel|ointment/i.test(name)
    ? 'tube'
    : /drops|spray|suspension|solution|sanitiser/i.test(name)
      ? 'bottle'
      : /powder|salts|nutrition/i.test(name)
        ? 'sachet'
        : /thermometer|monitor|strips|dressing|bandage|pack/i.test(name)
          ? 'care'
          : 'carton';
  const words = name.split(/\s+/);
  const firstLine = words.slice(0, Math.ceil(words.length / 2)).join(' ');
  const secondLine = words.slice(Math.ceil(words.length / 2)).join(' ');

  return (
    <div className={`overflow-hidden bg-brand-50 ${className}`}>
      <svg
        role="img"
        aria-label={`Synthetic demo packaging illustration for ${name}; not for sale`}
        viewBox="0 0 640 480"
        className="h-full w-full"
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="640" height="480" fill={palette.panel} />
        <circle cx="530" cy="90" r="85" fill={palette.soft} opacity=".55" />
        <circle cx="100" cy="390" r="110" fill={palette.soft} opacity=".4" />
        <ellipse cx="320" cy="402" rx="170" ry="22" fill="#18365c" opacity=".12" />
        {shape === 'bottle' ? (
          <g>
            <rect x="260" y="106" width="120" height="48" rx="8" fill={palette.accent} />
            <path
              d="M276 150h88v30c46 22 66 64 66 116v54c0 20-16 36-36 36H246c-20 0-36-16-36-36v-54c0-52 20-94 66-116z"
              fill="#ffffff"
              stroke="#d7e0ec"
              strokeWidth="5"
            />
            <rect x="218" y="226" width="204" height="126" rx="14" fill={palette.soft} />
            <path d="M218 244h204" stroke={palette.accent} strokeWidth="12" />
            <path
              d="M256 284h128M256 306h92"
              stroke={palette.accent}
              strokeWidth="7"
              strokeLinecap="round"
              opacity=".45"
            />
            <circle cx="320" cy="338" r="14" fill={palette.accent} opacity=".8" />
          </g>
        ) : shape === 'tube' ? (
          <g transform="rotate(-8 320 250)">
            <path d="M246 100h148l-18 222H264z" fill="#ffffff" stroke="#d7e0ec" strokeWidth="5" />
            <path d="M246 100h148l-8 60H254z" fill={palette.soft} />
            <path d="M254 178h132" stroke={palette.accent} strokeWidth="13" />
            <path
              d="M274 226h92M274 248h75"
              stroke={palette.accent}
              strokeWidth="7"
              strokeLinecap="round"
              opacity=".45"
            />
            <path d="M275 322h90l-8 42h-74z" fill={palette.accent} />
          </g>
        ) : shape === 'sachet' ? (
          <g>
            <path d="M237 86h166l24 294H213z" fill="#ffffff" stroke="#d7e0ec" strokeWidth="5" />
            <path d="M237 86h166l8 62H229z" fill={palette.soft} />
            <path d="M228 176h180" stroke={palette.accent} strokeWidth="14" />
            <path
              d="M270 236h96M270 259h72"
              stroke={palette.accent}
              strokeWidth="7"
              strokeLinecap="round"
              opacity=".45"
            />
            <path
              d="M275 314c20-20 41-20 61 0s41 20 61 0"
              fill="none"
              stroke={palette.accent}
              strokeWidth="9"
              strokeLinecap="round"
            />
          </g>
        ) : shape === 'care' ? (
          <g>
            <rect
              x="188"
              y="144"
              width="264"
              height="204"
              rx="28"
              fill="#ffffff"
              stroke="#d7e0ec"
              strokeWidth="5"
            />
            <rect x="188" y="144" width="264" height="60" rx="26" fill={palette.soft} />
            <path d="M188 202h264" stroke={palette.accent} strokeWidth="12" />
            <rect x="238" y="232" width="164" height="34" rx="17" fill={palette.panel} />
            <path
              d="M254 286h132"
              stroke={palette.accent}
              strokeWidth="8"
              strokeLinecap="round"
              opacity=".45"
            />
            <circle cx="320" cy="323" r="11" fill={palette.accent} />
          </g>
        ) : (
          <g>
            <path d="M220 88h174l34 34v258H220z" fill="#ffffff" stroke="#d7e0ec" strokeWidth="5" />
            <path
              d="M394 88v38h34"
              fill={palette.soft}
              stroke="#d7e0ec"
              strokeWidth="5"
              strokeLinejoin="round"
            />
            <path d="M220 164h208" stroke={palette.accent} strokeWidth="14" />
            <rect x="250" y="194" width="148" height="35" rx="17" fill={palette.panel} />
            <path
              d="M260 270h128M260 292h98"
              stroke={palette.accent}
              strokeWidth="7"
              strokeLinecap="round"
              opacity=".42"
            />
            <g transform="translate(268 328) rotate(-8)">
              <rect
                width="116"
                height="34"
                rx="17"
                fill={palette.soft}
                stroke={palette.accent}
                strokeWidth="3"
              />
              <path d="M58 2v30" stroke={palette.accent} strokeWidth="3" opacity=".55" />
            </g>
          </g>
        )}
        <text
          x="320"
          y="260"
          fill={palette.accent}
          fontFamily="Arial, sans-serif"
          fontSize="18"
          fontWeight="700"
          textAnchor="middle"
        >
          {firstLine}
        </text>
        {secondLine && (
          <text
            x="320"
            y="284"
            fill={palette.accent}
            fontFamily="Arial, sans-serif"
            fontSize="16"
            fontWeight="600"
            textAnchor="middle"
          >
            {secondLine}
          </text>
        )}
        <rect x="219" y="412" width="202" height="32" rx="16" fill="#ffffff" opacity=".88" />
        <text
          x="320"
          y="433"
          fill="#3c526f"
          fontFamily="Arial, sans-serif"
          fontSize="12"
          fontWeight="700"
          textAnchor="middle"
          letterSpacing="1.5"
        >
          SYNTHETIC DEMO · NOT FOR SALE
        </text>
      </svg>
    </div>
  );
}
