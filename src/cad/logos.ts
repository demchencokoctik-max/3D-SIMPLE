export type LogoCategory = 'tech' | 'symbols' | 'maker';

export interface BuiltinLogo {
  id: string;
  name: string;
  category: LogoCategory;
  svg: string;
}

export const BUILTIN_LOGOS: BuiltinLogo[] = [
  {
    id: 'gear',
    name: 'Шестірня',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M43 6 L57 6 L59 17 A34 34 0 0 1 68 21 L77 14 L87 24 L80 33 A34 34 0 0 1 84 42 L95 44 L95 58 L84 60 A34 34 0 0 1 80 69 L87 78 L77 88 L68 81 A34 34 0 0 1 59 85 L57 96 L43 96 L41 85 A34 34 0 0 1 32 81 L23 88 L13 78 L20 69 A34 34 0 0 1 16 60 L5 58 L5 44 L16 42 A34 34 0 0 1 20 33 L13 24 L23 14 L32 21 A34 34 0 0 1 41 17 Z M50 32 A19 19 0 1 0 50 70 A19 19 0 1 0 50 32 Z"/>
    </svg>`,
  },
  {
    id: 'chip',
    name: 'Мікрочип',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M26 26 H74 V74 H26 Z M38 38 V62 H62 V38 Z"/>
      <rect x="33" y="8" width="7" height="14" fill="#000"/>
      <rect x="46.5" y="8" width="7" height="14" fill="#000"/>
      <rect x="60" y="8" width="7" height="14" fill="#000"/>
      <rect x="33" y="78" width="7" height="14" fill="#000"/>
      <rect x="46.5" y="78" width="7" height="14" fill="#000"/>
      <rect x="60" y="78" width="7" height="14" fill="#000"/>
      <rect x="8" y="33" width="14" height="7" fill="#000"/>
      <rect x="8" y="46.5" width="14" height="7" fill="#000"/>
      <rect x="8" y="60" width="14" height="7" fill="#000"/>
      <rect x="78" y="33" width="14" height="7" fill="#000"/>
      <rect x="78" y="46.5" width="14" height="7" fill="#000"/>
      <rect x="78" y="60" width="14" height="7" fill="#000"/>
    </svg>`,
  },
  {
    id: 'power',
    name: 'Живлення',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <rect x="45" y="8" width="10" height="38" rx="4" fill="#000"/>
      <path fill="#000" d="M69.5 26.2 A34 34 0 1 1 30.5 26.2 L36.2 34.3 A24 24 0 1 0 63.8 34.3 Z"/>
    </svg>`,
  },
  {
    id: 'bolt',
    name: 'Блискавка',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" d="M56 6 L20 55 L46 55 L38 94 L80 43 L53 43 Z"/>
    </svg>`,
  },
  {
    id: 'wifi',
    name: 'Wi-Fi',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" d="M10 38 C32 16 68 16 90 38 L82 46 C64 28 36 28 18 46 Z"/>
      <path fill="#000" d="M23 52 C38 37 62 37 77 52 L69 60 C58 49 42 49 31 60 Z"/>
      <path fill="#000" d="M36 66 C44 58 56 58 64 66 L50 82 Z"/>
    </svg>`,
  },
  {
    id: 'usb',
    name: 'USB',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" d="M50 8 L61 23 H54 V70 L67 57 V46 H62 V32 H78 V46 H73 V60 L54 78 V84 A9 9 0 1 1 46 84 V66 L26 48 V36 A8 8 0 1 1 34 36 V44 L46 55 V23 H39 Z"/>
    </svg>`,
  },
  {
    id: 'battery',
    name: 'Батарея',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M10 28 H82 V40 H92 V60 H82 V72 H10 Z M18 36 V64 H74 V36 Z"/>
      <rect x="23" y="41" width="13" height="18" fill="#000"/>
      <rect x="40" y="41" width="13" height="18" fill="#000"/>
      <rect x="57" y="41" width="12" height="18" fill="#000"/>
    </svg>`,
  },
  {
    id: 'fan',
    name: 'Кулер',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="13" fill="#000"/>
      <path fill="#000" d="M46 39 C40 20 50 8 66 12 C76 15 74 30 59 42 Z"/>
      <path fill="#000" d="M61 52 C80 54 88 68 78 81 C71 89 58 81 53 62 Z"/>
      <path fill="#000" d="M41 58 C27 72 13 69 12 53 C12 42 26 39 42 46 Z"/>
    </svg>`,
  },
  {
    id: 'antenna',
    name: 'Радіо',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <circle cx="50" cy="38" r="8" fill="#000"/>
      <path fill="#000" d="M45 48 H55 L64 90 H36 Z"/>
      <path fill="#000" d="M31 20 L37 26 A18 18 0 0 0 37 50 L31 56 A26 26 0 0 1 31 20 Z"/>
      <path fill="#000" d="M69 20 A26 26 0 0 1 69 56 L63 50 A18 18 0 0 0 63 26 Z"/>
      <path fill="#000" d="M19 10 L25 16 A34 34 0 0 0 25 60 L19 66 A42 42 0 0 1 19 10 Z"/>
      <path fill="#000" d="M81 10 A42 42 0 0 1 81 66 L75 60 A34 34 0 0 0 75 16 Z"/>
    </svg>`,
  },
  {
    id: 'speaker',
    name: 'Аудіо',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" d="M12 37 H29 L53 16 V84 L29 63 H12 Z"/>
      <path fill="#000" d="M64 34 L70 28 A30 30 0 0 1 70 72 L64 66 A22 22 0 0 0 64 34 Z"/>
      <path fill="#000" d="M76 22 L82 16 A46 46 0 0 1 82 84 L76 78 A38 38 0 0 0 76 22 Z"/>
    </svg>`,
  },
  {
    id: 'temp',
    name: 'Темп.',
    category: 'tech',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M40 16 A10 10 0 0 1 60 16 V56 A20 20 0 1 1 40 56 Z M45 20 V60 A13 13 0 1 0 55 60 V20 Z"/>
      <path fill="#000" d="M47 34 H53 V63.5 A9.5 9.5 0 1 1 47 63.5 Z"/>
      <rect x="66" y="24" width="12" height="6" fill="#000"/>
      <rect x="66" y="38" width="9" height="6" fill="#000"/>
      <rect x="66" y="52" width="12" height="6" fill="#000"/>
    </svg>`,
  },
  {
    id: 'wrench',
    name: 'Ключ',
    category: 'maker',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" d="M84 16 C75 10 61 12 54 21 C49 27 49 36 52 43 L16 79 C12 83 12 89 16 93 C20 97 26 97 30 93 L66 57 C73 60 82 60 88 55 C97 48 99 34 93 25 L79 39 L69 29 Z"/>
    </svg>`,
  },
  {
    id: 'cube',
    name: 'Куб CAD',
    category: 'maker',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" d="M50 10 L86 29 L50 48 L14 29 Z"/>
      <path fill="#000" d="M12 35 L47 54 V90 L12 71 Z"/>
      <path fill="#000" d="M88 35 L53 54 V90 L88 71 Z"/>
    </svg>`,
  },
  {
    id: 'hex',
    name: 'Гайка',
    category: 'maker',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M50 8 L88 29 V71 L50 92 L12 71 V29 Z M50 31 A19 19 0 1 0 50 69 A19 19 0 1 0 50 31 Z"/>
    </svg>`,
  },
  {
    id: 'tux',
    name: 'Пінгвін',
    category: 'maker',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M50 8 C35 8 27 19 27 35 L13 59 L23 64 L30 52 C29 70 33 82 37 87 H22 V94 H44 V88 C48 89 52 89 56 88 V94 H78 V87 H63 C67 82 71 70 70 52 L77 64 L87 59 L73 35 C73 19 65 8 50 8 Z M35 48 C35 40 42 36 50 36 C58 36 65 40 65 48 C68 64 63 80 50 80 C37 80 32 64 35 48 Z M41 20 A4 4 0 1 0 41 28 A4 4 0 1 0 41 20 Z M59 20 A4 4 0 1 0 59 28 A4 4 0 1 0 59 20 Z M45 27 H55 L50 33 Z"/>
    </svg>`,
  },
  {
    id: 'gamepad',
    name: 'Геймпад',
    category: 'maker',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M28 28 H72 C85 28 94 42 92 66 C90 77 80 80 73 73 L64 62 H36 L27 73 C20 80 10 77 8 66 C6 42 15 28 28 28 Z M29 39 V45 H23 V51 H29 V57 H35 V51 H41 V45 H35 V39 Z M72 39 A4.5 4.5 0 1 0 72 48 A4.5 4.5 0 1 0 72 39 Z M63 48 A4.5 4.5 0 1 0 63 57 A4.5 4.5 0 1 0 63 48 Z"/>
    </svg>`,
  },
  {
    id: 'warning',
    name: 'Увага',
    category: 'symbols',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M50 10 L92 86 H8 Z M46 37 V62 H54 V37 Z M46 68 V77 H54 V68 Z"/>
    </svg>`,
  },
  {
    id: 'shield',
    name: 'Щит',
    category: 'symbols',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M50 8 L86 22 V48 C86 71 70 86 50 94 C30 86 14 71 14 48 V22 Z M45 66 L70 40 L63 33 L45 52 L37 44 L30 51 Z"/>
    </svg>`,
  },
  {
    id: 'lock',
    name: 'Замок',
    category: 'symbols',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M30 42 V30 A20 20 0 0 1 70 30 V42 H80 V90 H20 V42 Z M40 42 H60 V30 A10 10 0 0 0 40 30 Z M50 56 A6.5 6.5 0 0 0 46 68 V78 H54 V68 A6.5 6.5 0 0 0 50 56 Z"/>
    </svg>`,
  },
  {
    id: 'star',
    name: 'Зірка',
    category: 'symbols',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" d="M50 8 L62 35 L92 38 L69 58 L76 88 L50 72 L24 88 L31 58 L8 38 L38 35 Z"/>
    </svg>`,
  },
  {
    id: 'heart',
    name: 'Серце',
    category: 'symbols',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" d="M50 88 C50 88 12 64 12 36 C12 21 23 12 36 12 C43 12 48 16 50 21 C52 16 57 12 64 12 C77 12 88 21 88 36 C88 64 50 88 50 88 Z"/>
    </svg>`,
  },
  {
    id: 'flame',
    name: 'Полумʼя',
    category: 'symbols',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" d="M53 8 C62 24 78 34 78 58 C78 77 65 92 49 92 C32 92 20 79 20 61 C20 45 30 35 36 28 C35 38 41 44 45 45 C42 32 46 18 53 8 Z"/>
    </svg>`,
  },
  {
    id: 'skull',
    name: 'Череп',
    category: 'symbols',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <path fill="#000" fill-rule="evenodd" d="M50 10 C27 10 14 26 14 48 C14 60 20 69 29 74 V88 H39 V78 H46 V88 H54 V78 H61 V88 H71 V74 C80 69 86 60 86 48 C86 26 73 10 50 10 Z M34 42 A8 8 0 1 0 34 58 A8 8 0 1 0 34 42 Z M66 42 A8 8 0 1 0 66 58 A8 8 0 1 0 66 42 Z M50 58 L44 69 H56 Z"/>
    </svg>`,
  },
  {
    id: 'paw',
    name: 'Лапа',
    category: 'symbols',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <circle cx="24" cy="40" r="9" fill="#000"/>
      <circle cx="41" cy="24" r="9.5" fill="#000"/>
      <circle cx="59" cy="24" r="9.5" fill="#000"/>
      <circle cx="76" cy="40" r="9" fill="#000"/>
      <path fill="#000" d="M50 45 C36 45 25 58 25 71 C25 81 33 86 41 84 C46 83 48 81 50 81 C52 81 54 83 59 84 C67 86 75 81 75 71 C75 58 64 45 50 45 Z"/>
    </svg>`,
  },
];

export function getBuiltinLogoById(id: string): BuiltinLogo {
  return BUILTIN_LOGOS.find((item) => item.id === id) ?? BUILTIN_LOGOS[0];
}
