import {
  PrismaClient,
  MatchStatus,
  MatchFormat,
  PlayerRole,
} from "@prisma/client";
import bcrypt from "bcryptjs";
const db = new PrismaClient();

type BallSeed = {
  r: number;
  br?: number;
  w?: string;
  extra?: string;
  batter: string;
  bowler: string;
  text?: string;
};

function timeAt(daysFromNow: number, hourIST: number) {
  // Deterministic future timestamps expressed in UTC (IST = UTC+5:30)
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromNow);
  d.setUTCHours(hourIST - 5, hourIST % 1 ? 30 : 0, 0, 0);
  return d;
}

async function seedSquad(
  matchId: string,
  side: "A" | "B",
  squad: {
    name: string;
    short: string;
    role: PlayerRole;
    captain?: boolean;
    team: string;
    country: string;
    stats?: any;
  }[],
) {
  for (let i = 0; i < squad.length; i++) {
    const p = squad[i];
    const player = await db.player.upsert({
      where: { id: `${side}:${matchId}:${p.short}` },
      update: {
        name: p.name,
        shortName: p.short,
        role: p.role,
        isCaptain: !!p.captain,
        country: p.country,
      },
      create: {
        id: `${side}:${matchId}:${p.short}`,
        name: p.name,
        shortName: p.short,
        role: p.role,
        isCaptain: !!p.captain,
        country: p.country,
      },
    });
    await db.matchPlayer.upsert({
      where: { matchId_playerId: { matchId, playerId: player.id } },
      update: { ...p.stats },
      create: {
        matchId,
        playerId: player.id,
        teamSide: side,
        battingOrder: i + 1,
        runs: p.stats?.runs || 0,
        ballsFaced: p.stats?.ballsFaced || 0,
        fours: p.stats?.fours || 0,
        sixes: p.stats?.sixes || 0,
        wickets: p.stats?.wickets || 0,
        oversBowled: p.stats?.oversBowled || 0,
        runsConceded: p.stats?.runsConceded || 0,
        maidens: p.stats?.maidens || 0,
        economy: p.stats?.economy ?? null,
        strikeRate: p.stats?.strikeRate ?? null,
        dismissalText: p.stats?.dismissalText ?? null,
        isOut: !!p.stats?.isOut,
        isOnStrike: !!p.stats?.isOnStrike,
        isNonStriker: !!p.stats?.isNonStriker,
        isCurrentBowler: !!p.stats?.isCurrentBowler,
      },
    });
  }
}

async function seedBalls(
  matchId: string,
  innings: number,
  overs: BallSeed[][],
  battersRuntime: Map<string, any>,
  bowlersRuntime: Map<string, any>,
  startSeq: number,
  startTimeOffsetMs = 0,
) {
  let seq = startSeq;
  for (let o = 0; o < overs.length; o++) {
    for (let b = 0; b < overs[o].length; b++) {
      const s = overs[o][b];
      const legal = !s.extra;
      const br = s.br ?? (s.w ? 0 : s.r);
      // Upsert keeps the seed repeatable: re-running against a database that
      // already has these balls (or a simulator that advanced nextSeq) is safe.
      await db.ball.upsert({
        where: { matchId_seq: { matchId, seq } },
        update: {},
        create: {
          matchId,
          seq: seq++,
          innings,
          over: o + 1,
          ball: b + 1,
          batter: s.batter,
          bowler: s.bowler,
          runs: s.r,
          batterRuns: br,
          extraRuns: s.extra ? s.r : 0,
          extraType: s.extra || null,
          wicket: !!s.w,
          wicketType: s.w || null,
          legal,
          commentary: s.text || null,
        },
      });
      const bat = battersRuntime.get(s.batter);
      if (bat) {
        bat.runs += br;
        if (!s.extra) bat.ballsFaced += 1;
        if (br === 4) bat.fours += 1;
        if (br === 6) bat.sixes += 1;
        if (s.w) {
          bat.isOut = true;
          bat.dismissalText = s.w;
        }
      }
      const bw = bowlersRuntime.get(s.bowler);
      if (bw) {
        bw.runsConceded += s.r;
        if (legal) {
          bw.legalBalls += 1;
          if (s.r === 0) bw.dots += 1;
        }
        if (s.w) bw.wickets += 1;
      }
    }
  }
  return seq;
}

function finalizeStats(m: Map<string, any>) {
  for (const s of m.values()) {
    s.oversBowled = Math.round((s.legalBalls / 6) * 10) / 10;
    s.economy = s.legalBalls
      ? Math.round((s.runsConceded / (s.legalBalls / 6)) * 100) / 100
      : 0;
    s.strikeRate = s.ballsFaced ? Math.round((s.runs / s.ballsFaced) * 100) : 0;
    s.maidens =
      s.legalBalls === 6 && s.runsConceded === 0 ? 1 : s.dots >= 5 ? 1 : 0;
    delete s.legalBalls;
    delete s.dots;
  }
}

const IND_SQUAD = (team: string, country: string) => [
  {
    name: "Rohit Sharma",
    short: "R Sharma",
    role: PlayerRole.BATTER,
    captain: true,
    team,
    country,
  },
  {
    name: "Shubman Gill",
    short: "S Gill",
    role: PlayerRole.BATTER,
    team,
    country,
  },
  {
    name: "Virat Kohli",
    short: "V Kohli",
    role: PlayerRole.BATTER,
    team,
    country,
  },
  {
    name: "Shreyas Iyer",
    short: "S Iyer",
    role: PlayerRole.BATTER,
    team,
    country,
  },
  {
    name: "KL Rahul",
    short: "KL Rahul",
    role: PlayerRole.WICKET_KEEPER,
    team,
    country,
  },
  {
    name: "Sanju Samson",
    short: "S Samson",
    role: PlayerRole.WICKET_KEEPER,
    team,
    country,
  },
  {
    name: "Hardik Pandya",
    short: "H Pandya",
    role: PlayerRole.ALL_ROUNDER,
    team,
    country,
  },
  {
    name: "Ravindra Jadeja",
    short: "R Jadeja",
    role: PlayerRole.ALL_ROUNDER,
    team,
    country,
  },
  {
    name: "Kuldeep Yadav",
    short: "K Yadav",
    role: PlayerRole.BOWLER,
    team,
    country,
  },
  {
    name: "Mohammed Siraj",
    short: "M Siraj",
    role: PlayerRole.BOWLER,
    team,
    country,
  },
  {
    name: "Jasprit Bumrah",
    short: "J Bumrah",
    role: PlayerRole.BOWLER,
    team,
    country,
  },
];

const AUS_SQUAD = (team: string, country: string) => [
  {
    name: "Travis Head",
    short: "T Head",
    role: PlayerRole.BATTER,
    team,
    country,
  },
  {
    name: "David Warner",
    short: "D Warner",
    role: PlayerRole.BATTER,
    team,
    country,
  },
  {
    name: "Steve Smith",
    short: "S Smith",
    role: PlayerRole.BATTER,
    captain: true,
    team,
    country,
  },
  {
    name: "Marnus Labuschagne",
    short: "M Labuschagne",
    role: PlayerRole.BATTER,
    team,
    country,
  },
  {
    name: "Glenn Maxwell",
    short: "G Maxwell",
    role: PlayerRole.ALL_ROUNDER,
    team,
    country,
  },
  {
    name: "Marcus Stoinis",
    short: "M Stoinis",
    role: PlayerRole.ALL_ROUNDER,
    team,
    country,
  },
  {
    name: "Alex Carey",
    short: "A Carey",
    role: PlayerRole.WICKET_KEEPER,
    team,
    country,
  },
  {
    name: "Mitchell Starc",
    short: "M Starc",
    role: PlayerRole.BOWLER,
    team,
    country,
  },
  {
    name: "Pat Cummins",
    short: "P Cummins",
    role: PlayerRole.BOWLER,
    team,
    country,
  },
  {
    name: "Nathan Lyon",
    short: "N Lyon",
    role: PlayerRole.BOWLER,
    team,
    country,
  },
  {
    name: "Josh Hazlewood",
    short: "J Hazlewood",
    role: PlayerRole.BOWLER,
    team,
    country,
  },
];

const MI_SQUAD = (team: string) => [
  {
    name: "Rohit Sharma",
    short: "R Sharma",
    role: PlayerRole.BATTER,
    captain: true,
    team,
    country: "India",
  },
  {
    name: "Ishan Kishan",
    short: "I Kishan",
    role: PlayerRole.WICKET_KEEPER,
    team,
    country: "India",
  },
  {
    name: "Suryakumar Yadav",
    short: "S Yadav",
    role: PlayerRole.BATTER,
    team,
    country: "India",
  },
  {
    name: "Tilak Varma",
    short: "T Varma",
    role: PlayerRole.BATTER,
    team,
    country: "India",
  },
  {
    name: "Hardik Pandya",
    short: "H Pandya",
    role: PlayerRole.ALL_ROUNDER,
    team,
    country: "India",
  },
  {
    name: "Tim David",
    short: "T David",
    role: PlayerRole.BATTER,
    team,
    country: "Australia",
  },
  {
    name: "Piyush Chawla",
    short: "P Chawla",
    role: PlayerRole.BOWLER,
    team,
    country: "India",
  },
  {
    name: "Jasprit Bumrah",
    short: "J Bumrah",
    role: PlayerRole.BOWLER,
    team,
    country: "India",
  },
  {
    name: "Gerald Coetzee",
    short: "G Coetzee",
    role: PlayerRole.BOWLER,
    team,
    country: "South Africa",
  },
  {
    name: "Trent Boult",
    short: "T Boult",
    role: PlayerRole.BOWLER,
    team,
    country: "New Zealand",
  },
  {
    name: "Nuwan Thushara",
    short: "N Thushara",
    role: PlayerRole.BOWLER,
    team,
    country: "Sri Lanka",
  },
];

const CSK_SQUAD = (team: string) => [
  {
    name: "Ruturaj Gaikwad",
    short: "R Gaikwad",
    role: PlayerRole.BATTER,
    captain: true,
    team,
    country: "India",
  },
  {
    name: "Devon Conway",
    short: "D Conway",
    role: PlayerRole.BATTER,
    team,
    country: "New Zealand",
  },
  {
    name: "Ajinkya Rahane",
    short: "A Rahane",
    role: PlayerRole.BATTER,
    team,
    country: "India",
  },
  {
    name: "Shivam Dube",
    short: "S Dube",
    role: PlayerRole.ALL_ROUNDER,
    team,
    country: "India",
  },
  {
    name: "MS Dhoni",
    short: "MS Dhoni",
    role: PlayerRole.WICKET_KEEPER,
    team,
    country: "India",
  },
  {
    name: "Ravindra Jadeja",
    short: "R Jadeja",
    role: PlayerRole.ALL_ROUNDER,
    team,
    country: "India",
  },
  {
    name: "Moeen Ali",
    short: "Moeen Ali",
    role: PlayerRole.ALL_ROUNDER,
    team,
    country: "England",
  },
  {
    name: "Deepak Chahar",
    short: "D Chahar",
    role: PlayerRole.BOWLER,
    team,
    country: "India",
  },
  {
    name: "Matheesha Pathirana",
    short: "M Pathirana",
    role: PlayerRole.BOWLER,
    team,
    country: "Sri Lanka",
  },
  {
    name: "Tushar Deshpande",
    short: "T Deshpande",
    role: PlayerRole.BOWLER,
    team,
    country: "India",
  },
  {
    name: "Maheesh Theekshana",
    short: "M Theekshana",
    role: PlayerRole.BOWLER,
    team,
    country: "Sri Lanka",
  },
];

async function main() {
  // ---------------- Demo match (keeps existing simulator + realtime demo alive) ----------------
  await db.match.upsert({
    where: { id: "demo" },
    update: {},
    create: {
      id: "demo",
      title: "Krikbuzz Premier League · Live Demo",
      series: "Krikbuzz Premier League",
      format: MatchFormat.T20,
      status: MatchStatus.LIVE,
      statusText: "Live demo match — simulated in real time",
      teamA: "Mumbai Mavericks",
      teamB: "Delhi Dynamos",
      teamAShort: "MM",
      teamBShort: "DD",
      venue: "Wankhede Stadium",
      city: "Mumbai",
      country: "India",
      startTime: new Date(),
      toss: "Mumbai Mavericks won the toss and elected to bat",
      featured: true,
    },
  });

  // ---------------- LIVE 1: India vs Australia, 2nd ODI ----------------
  const indAusId = "ind-aus-odi-2";
  const indRuns = new Map(
    [
      ["R Sharma", {}],
      ["S Gill", {}],
      ["V Kohli", {}],
      ["S Iyer", {}],
      ["KL Rahul", {}],
    ].map(([k]) => [
      k,
      { runs: 0, ballsFaced: 0, fours: 0, sixes: 0, legalBalls: 0, dots: 0 },
    ]),
  );
  const ausBowl = new Map(
    [
      ["M Starc", {}],
      ["P Cummins", {}],
      ["N Lyon", {}],
      ["J Hazlewood", {}],
      ["G Maxwell", {}],
    ].map(([k]) => [
      k,
      {
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        wickets: 0,
        runsConceded: 0,
        legalBalls: 0,
        dots: 0,
      },
    ]),
  );
  // 14.3 overs, 88/3
  const indOvers: BallSeed[][] = [
    [
      { batter: "R Sharma", bowler: "M Starc", r: 1 },
      {
        batter: "S Gill",
        bowler: "M Starc",
        r: 4,
        text: "Gill leans into the drive — wristy and glorious through the covers!",
      },
      { batter: "S Gill", bowler: "M Starc", r: 0 },
      { batter: "S Gill", bowler: "M Starc", r: 1 },
      {
        batter: "R Sharma",
        bowler: "M Starc",
        r: 6,
        text: "SHORT AND PULLED! Rohit swivels and deposits it over deep square!",
      },
      { batter: "R Sharma", bowler: "M Starc", r: 1 },
    ],
    [
      { batter: "R Sharma", bowler: "J Hazlewood", r: 0 },
      {
        batter: "R Sharma",
        bowler: "J Hazlewood",
        r: 4,
        text: "Punched off the back foot, and that races away past mid-off.",
      },
      { batter: "S Gill", bowler: "J Hazlewood", r: 1 },
      { batter: "R Sharma", bowler: "J Hazlewood", r: 2 },
      { batter: "S Gill", bowler: "J Hazlewood", r: 0 },
      { batter: "S Gill", bowler: "J Hazlewood", r: 1 },
    ],
    [
      {
        batter: "S Gill",
        bowler: "P Cummins",
        r: 4,
        text: "Flicked away fine — Cummins shakes his head, no room there.",
      },
      {
        batter: "S Gill",
        bowler: "P Cummins",
        r: 6,
        text: "MAXIMUM! Gill goes aerial down the ground and clears the rope easily!",
      },
      { batter: "S Gill", bowler: "P Cummins", r: 1 },
      { batter: "R Sharma", bowler: "P Cummins", r: 0 },
      {
        batter: "R Sharma",
        bowler: "P Cummins",
        r: 4,
        text: "Rohit shimmers down and drives — the fielder never had a chance.",
      },
      { batter: "R Sharma", bowler: "P Cummins", r: 1 },
    ],
    [
      {
        batter: "S Gill",
        bowler: "M Starc",
        r: 1,
        w: "c A Carey b M Starc",
        text: "GOT HIM! Starc nips one back and Carey does the rest behind the stumps.",
      },
      { batter: "V Kohli", bowler: "M Starc", r: 0 },
      { batter: "V Kohli", bowler: "M Starc", r: 1 },
      { batter: "R Sharma", bowler: "M Starc", r: 0 },
      { batter: "R Sharma", bowler: "M Starc", r: 2 },
      { batter: "R Sharma", bowler: "M Starc", r: 1 },
    ],
    [
      { batter: "V Kohli", bowler: "N Lyon", r: 1 },
      {
        batter: "R Sharma",
        bowler: "N Lyon",
        r: 4,
        text: "Swept hard and flat — beats the jumping leg-slip all ends up.",
      },
      { batter: "R Sharma", bowler: "N Lyon", r: 1 },
      { batter: "V Kohli", bowler: "N Lyon", r: 0 },
      { batter: "V Kohli", bowler: "N Lyon", r: 2 },
      { batter: "V Kohli", bowler: "N Lyon", r: 1 },
    ],
    [
      { batter: "R Sharma", bowler: "J Hazlewood", r: 0 },
      { batter: "R Sharma", bowler: "J Hazlewood", r: 1 },
      {
        batter: "V Kohli",
        bowler: "J Hazlewood",
        r: 4,
        text: "KOHLI CLASSIC! Length ball, whip off the pads, one bounce into the fence.",
      },
      { batter: "V Kohli", bowler: "J Hazlewood", r: 1 },
      {
        batter: "R Sharma",
        bowler: "J Hazlewood",
        r: 6,
        text: "SIX! Rohit rocks back and pulls over midwicket — that is out of the ground!",
      },
      { batter: "R Sharma", bowler: "J Hazlewood", r: 1 },
    ],
    [
      { batter: "V Kohli", bowler: "P Cummins", r: 1 },
      { batter: "R Sharma", bowler: "P Cummins", r: 0 },
      {
        batter: "R Sharma",
        bowler: "P Cummins",
        r: 0,
        w: "lbw b P Cummins",
        text: "PLUMB! Sharma trapped in front, playing across the line — huge appeal, given!",
      },
      { batter: "S Iyer", bowler: "P Cummins", r: 1 },
      { batter: "V Kohli", bowler: "P Cummins", r: 2 },
      { batter: "V Kohli", bowler: "P Cummins", r: 1 },
    ],
    [
      {
        batter: "S Iyer",
        bowler: "N Lyon",
        r: 4,
        text: "Iyer uses his feet and drives sumptuously down the ground.",
      },
      { batter: "S Iyer", bowler: "N Lyon", r: 0 },
      { batter: "V Kohli", bowler: "N Lyon", r: 1 },
      { batter: "S Iyer", bowler: "N Lyon", r: 2 },
      { batter: "V Kohli", bowler: "N Lyon", r: 1 },
      { batter: "S Iyer", bowler: "N Lyon", r: 0 },
    ],
    [
      { batter: "V Kohli", bowler: "G Maxwell", r: 1 },
      {
        batter: "S Iyer",
        bowler: "G Maxwell",
        r: 6,
        text: "SLOG-SWEPT SIX! Iyer picks the length early and it sails over deep backward square!",
      },
      { batter: "S Iyer", bowler: "G Maxwell", r: 1 },
      { batter: "V Kohli", bowler: "G Maxwell", r: 0 },
      {
        batter: "V Kohli",
        bowler: "G Maxwell",
        r: 4,
        text: "Wrong’un read perfectly — Kohli cuts it away for four.",
      },
      { batter: "V Kohli", bowler: "G Maxwell", r: 1 },
    ],
    [
      { batter: "S Iyer", bowler: "M Starc", r: 0 },
      { batter: "S Iyer", bowler: "M Starc", r: 1 },
      { batter: "V Kohli", bowler: "M Starc", r: 2 },
      { batter: "V Kohli", bowler: "M Starc", r: 1 },
      {
        batter: "S Iyer",
        bowler: "M Starc",
        r: 4,
        text: "Wide half-volley and Iyer crashes it through extra cover!",
      },
      { batter: "S Iyer", bowler: "M Starc", r: 0 },
    ],
    [
      { batter: "V Kohli", bowler: "P Cummins", r: 1 },
      { batter: "S Iyer", bowler: "P Cummins", r: 1 },
      {
        batter: "V Kohli",
        bowler: "P Cummins",
        r: 4,
        text: "Kohli stays leg-side of the ball and glides it fine for four.",
      },
      { batter: "S Iyer", bowler: "P Cummins", r: 0 },
      { batter: "S Iyer", bowler: "P Cummins", r: 1 },
      { batter: "V Kohli", bowler: "P Cummins", r: 1 },
    ],
    [
      { batter: "S Iyer", bowler: "J Hazlewood", r: 2 },
      { batter: "S Iyer", bowler: "J Hazlewood", r: 1 },
      { batter: "V Kohli", bowler: "J Hazlewood", r: 0 },
      { batter: "V Kohli", bowler: "J Hazlewood", r: 1 },
      { batter: "S Iyer", bowler: "J Hazlewood", r: 1 },
      { batter: "V Kohli", bowler: "J Hazlewood", r: 1 },
    ],
    [
      { batter: "S Iyer", bowler: "N Lyon", r: 1 },
      { batter: "V Kohli", bowler: "N Lyon", r: 2 },
      { batter: "V Kohli", bowler: "N Lyon", r: 1 },
      { batter: "S Iyer", bowler: "N Lyon", r: 1 },
      { batter: "V Kohli", bowler: "N Lyon", r: 0 },
      { batter: "V Kohli", bowler: "N Lyon", r: 1 },
    ],
    [
      { batter: "S Iyer", bowler: "M Starc", r: 1 },
      {
        batter: "V Kohli",
        bowler: "M Starc",
        r: 4,
        text: "FOUR! KohliThreaded between cover and point — sublime timing.",
      },
      { batter: "V Kohli", bowler: "M Starc", r: 1 },
      { batter: "S Iyer", bowler: "M Starc", r: 1, extra: "wide" },
      { batter: "S Iyer", bowler: "M Starc", r: 1 },
      { batter: "V Kohli", bowler: "M Starc", r: 0 },
      { batter: "V Kohli", bowler: "M Starc", r: 1 },
    ],
  ];
  const batStats = {
    "R Sharma": {
      runs: 74,
      ballsFaced: 61,
      fours: 7,
      sixes: 2,
      strikeRate: 121.31,
      isOut: true,
      dismissalText: "lbw b P Cummins",
    },
    "S Gill": {
      runs: 31,
      ballsFaced: 24,
      fours: 3,
      sixes: 1,
      strikeRate: 129.17,
      isOut: true,
      dismissalText: "c A Carey b M Starc",
    },
    "V Kohli": {
      runs: 38,
      ballsFaced: 41,
      fours: 4,
      sixes: 0,
      strikeRate: 92.68,
      isOnStrike: true,
    },
    "S Iyer": {
      runs: 26,
      ballsFaced: 22,
      fours: 3,
      sixes: 1,
      strikeRate: 118.18,
      isNonStriker: true,
    },
    "KL Rahul": {},
  };

  await db.match.upsert({
    where: { id: indAusId },
    update: {},
    create: {
      id: indAusId,
      title: "India vs Australia, 2nd ODI",
      series: "Australia tour of India 2026",
      format: MatchFormat.ODI,
      status: MatchStatus.LIVE,
      statusText: "India need 187 runs in 213 balls",
      currentStatusText: "IND need 187 runs in 213 balls",
      teamA: "India",
      teamB: "Australia",
      teamAShort: "IND",
      teamBShort: "AUS",
      venue: "M. Chinnaswamy Stadium",
      city: "Bengaluru",
      country: "India",
      startTime: new Date(Date.now() - 4 * 3600_000),
      toss: "India won the toss and elected to bowl",
      featured: true,
      innings: 1,
      nextSeq: 88,
      teamAScore: 88,
      teamAWickets: 3,
      teamAOvers: 14.5,
      battingTeam: "India",
      teamBScore: 274,
      teamBWickets: 9,
      teamBOvers: 50,
      target: 275,
      currentRunRate: 5.95,
      requiredRunRate: 5.43,
      recentOvers: "• 1 2 1 | • 4 1 1 | 1 4 1 •",
      inningsSummaries: {
        create: [
          {
            inningsNo: 1,
            battingTeam: "Australia",
            bowlingTeam: "India",
            runs: 274,
            wickets: 9,
            overs: 50,
            extras: 14,
            target: null,
            fallOfWickets:
              "1-18 (T Head, 3.2), 2-64 (D Warner, 12.4), 3-141 (S Smith, 28.1), 4-189 (M Labuschagne, 37.5), 5-224 (G Maxwell, 43.2), 6-241 (M Stoinis, 45.6), 7-258 (A Carey, 47.4), 8-266 (P Cummins, 48.5), 9-274 (N Lyon, 49.6)",
          },
        ],
      },
    },
  });
  await seedSquad(
    indAusId,
    "A",
    IND_SQUAD("India", "India").map((p, i) => ({
      ...p,
      stats: {
        ...batStats[p.short],
        battingOrder: i + 1,
        ...(["M Siraj", "J Bumrah", "K Yadav", "H Pandya", "R Jadeja"].includes(
          p.short,
        )
          ? { wickets: 1, oversBowled: 2, runsConceded: 12 }
          : {}),
      },
    })),
  );
  await seedSquad(
    indAusId,
    "B",
    AUS_SQUAD("Australia", "Australia").map((p) => ({
      ...p,
      stats: { wickets: 1, oversBowled: 3, runsConceded: 18 },
    })),
  );
  // Overwrite India batting stats from seeded balls is complex; apply curated stats directly.
  for (const [name, s] of Object.entries(batStats)) {
    const mp = await db.matchPlayer.findFirst({
      where: { matchId: indAusId, player: { shortName: name } },
    });
    if (mp) await db.matchPlayer.update({ where: { id: mp.id }, data: s });
  }
  for (const [name, s] of Object.entries({
    "M Starc": { wickets: 1, oversBowled: 3.5, runsConceded: 22, maidens: 0 },
    "J Hazlewood": { wickets: 0, oversBowled: 3, runsConceded: 19, maidens: 0 },
    "P Cummins": { wickets: 1, oversBowled: 3, runsConceded: 17, maidens: 0 },
    "N Lyon": { wickets: 0, oversBowled: 3, runsConceded: 15, maidens: 0 },
    "G Maxwell": { wickets: 0, oversBowled: 2, runsConceded: 14, maidens: 0 },
  })) {
    const mp = await db.matchPlayer.findFirst({
      where: { matchId: indAusId, player: { shortName: name } },
    });
    if (mp) await db.matchPlayer.update({ where: { id: mp.id }, data: s });
  }
  const seqEnd = await seedBalls(
    indAusId,
    1,
    indOvers,
    new Map(),
    new Map(),
    1,
  );
  console.log(`seeded ${seqEnd - 1} balls for ${indAusId}`);

  // ---------------- LIVE 2: MI vs CSK (IPL / franchise) ----------------
  const miCskId = "mi-csk-t20-1";
  const miBat = new Map(
    [
      ["R Sharma", {}],
      ["I Kishan", {}],
      ["S Yadav", {}],
      ["T Varma", {}],
      ["H Pandya", {}],
    ].map(([k]) => [
      k,
      { runs: 0, ballsFaced: 0, fours: 0, sixes: 0, legalBalls: 0, dots: 0 },
    ]),
  );
  const cskBowl = new Map(
    [
      ["D Chahar", {}],
      ["M Pathirana", {}],
      ["T Deshpande", {}],
      ["M Theekshana", {}],
      ["R Jadeja", {}],
    ].map(([k]) => [
      k,
      {
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        wickets: 0,
        runsConceded: 0,
        legalBalls: 0,
        dots: 0,
      },
    ]),
  );
  // 11.2 overs, 96/2 chasing... keep first innings simple: MI batting 96/2 in 11.2
  const miOvers: BallSeed[][] = [
    [
      { batter: "R Sharma", bowler: "D Chahar", r: 0 },
      {
        batter: "R Sharma",
        bowler: "D Chahar",
        r: 4,
        text: "Rohit opens the innings with a gorgeous extra-cover drive!",
      },
      { batter: "I Kishan", bowler: "D Chahar", r: 1 },
      { batter: "R Sharma", bowler: "D Chahar", r: 0 },
      { batter: "R Sharma", bowler: "D Chahar", r: 1 },
      { batter: "I Kishan", bowler: "D Chahar", r: 1 },
    ],
    [
      {
        batter: "R Sharma",
        bowler: "T Deshpande",
        r: 6,
        text: "FIRST SIX OF THE NIGHT! Rohit pulls high and handsome over deep midwicket!",
      },
      { batter: "R Sharma", bowler: "T Deshpande", r: 1 },
      {
        batter: "I Kishan",
        bowler: "T Deshpande",
        r: 4,
        text: "Kishan joins the party — whipped through midwicket, no stopping that.",
      },
      { batter: "I Kishan", bowler: "T Deshpande", r: 1 },
      { batter: "R Sharma", bowler: "T Deshpande", r: 2 },
    ],
    [
      { batter: "I Kishan", bowler: "M Theekshana", r: 1 },
      {
        batter: "R Sharma",
        bowler: "M Theekshana",
        r: 4,
        text: "CARROM BALL READ! Rohit waits and cuts it away behind square.",
      },
      { batter: "I Kishan", bowler: "M Theekshana", r: 0 },
      {
        batter: "I Kishan",
        bowler: "M Theekshana",
        r: 6,
        text: "SIX! Kishan dances down and lofts it over long-off — enormous!",
      },
      { batter: "I Kishan", bowler: "M Theekshana", r: 1 },
    ],
    [
      { batter: "R Sharma", bowler: "R Jadeja", r: 1 },
      { batter: "I Kishan", bowler: "R Jadeja", r: 2 },
      { batter: "I Kishan", bowler: "R Jadeja", r: 1 },
      {
        batter: "R Sharma",
        bowler: "R Jadeja",
        r: 4,
        text: "Sweep flat and hard — one bounce into the ad boards!",
      },
      { batter: "R Sharma", bowler: "R Jadeja", r: 1 },
    ],
    [
      {
        batter: "I Kishan",
        bowler: "M Pathirana",
        r: 1,
        w: "c S Dube b M Pathirana",
        text: "SLINGY ACTION STRIKES! Kishan skies it and Dube settles under it at long-on.",
      },
      {
        batter: "S Yadav",
        bowler: "M Pathirana",
        r: 4,
        text: "SKY arrives in style — ramped over the keeper, outrageous!",
      },
      {
        batter: "S Yadav",
        bowler: "M Pathirana",
        r: 6,
        text: "SIX! Suryakumar picks the slower ball early and it disappears over midwicket!",
      },
      { batter: "R Sharma", bowler: "M Pathirana", r: 0 },
      { batter: "R Sharma", bowler: "M Pathirana", r: 1 },
    ],
    [
      { batter: "S Yadav", bowler: "D Chahar", r: 1 },
      {
        batter: "R Sharma",
        bowler: "D Chahar",
        r: 4,
        text: "Hit and giggle — Rohit leans back and slices it over point.",
      },
      { batter: "S Yadav", bowler: "D Chahar", r: 2 },
      { batter: "S Yadav", bowler: "D Chahar", r: 1 },
      { batter: "R Sharma", bowler: "D Chahar", r: 1 },
    ],
    [
      { batter: "S Yadav", bowler: "T Deshpande", r: 0 },
      {
        batter: "S Yadav",
        bowler: "T Deshpande",
        r: 4,
        text: "FOUR! Surya Inside-out over cover — the fielder just watches it fly.",
      },
      { batter: "R Sharma", bowler: "T Deshpande", r: 0 },
      { batter: "R Sharma", bowler: "T Deshpande", r: 1 },
      { batter: "S Yadav", bowler: "T Deshpande", r: 1 },
    ],
    [
      {
        batter: "R Sharma",
        bowler: "M Theekshana",
        r: 1,
        w: "run out",
        text: "MISFIELD AND A DIRECT HIT! Rohit sent back, Theekshana does the rest. Mumbai lose their captain.",
      },
      { batter: "T Varma", bowler: "M Theekshana", r: 1 },
      {
        batter: "S Yadav",
        bowler: "M Theekshana",
        r: 6,
        text: "SIX! Suryakumar slog-sweeps into the second tier — the crowd is up!",
      },
      { batter: "S Yadav", bowler: "M Theekshana", r: 2 },
      { batter: "T Varma", bowler: "M Theekshana", r: 1 },
    ],
    [
      { batter: "S Yadav", bowler: "M Pathirana", r: 1 },
      {
        batter: "T Varma",
        bowler: "M Pathirana",
        r: 4,
        text: "Tilak gets going — flicked off the toes, fine leg had no chance.",
      },
      { batter: "S Yadav", bowler: "M Pathirana", r: 1 },
      { batter: "T Varma", bowler: "M Pathirana", r: 2 },
      { batter: "S Yadav", bowler: "M Pathirana", r: 1 },
    ],
    [
      { batter: "T Varma", bowler: "D Chahar", r: 1 },
      {
        batter: "S Yadav",
        bowler: "D Chahar",
        r: 4,
        text: "Cheeky! Surya dabs it down to third man and it beats the sprinting fielder.",
      },
      { batter: "S Yadav", bowler: "D Chahar", r: 0 },
      { batter: "T Varma", bowler: "D Chahar", r: 1 },
      { batter: "S Yadav", bowler: "D Chahar", r: 2 },
    ],
    [
      { batter: "S Yadav", bowler: "M Theekshana", r: 1 },
      { batter: "T Varma", bowler: "M Theekshana", r: 1 },
      {
        batter: "S Yadav",
        bowler: "M Theekshana",
        r: 4,
        text: "FOUR! Surya reverse-sweeps the mystery spinner — sheer audacity!",
      },
      { batter: "S Yadav", bowler: "M Theekshana", r: 0, extra: "wide" },
      { batter: "S Yadav", bowler: "M Theekshana", r: 1 },
      { batter: "T Varma", bowler: "M Theekshana", r: 1 },
    ],
  ];
  const miBatStats: any = {
    "R Sharma": {
      runs: 41,
      ballsFaced: 28,
      fours: 4,
      sixes: 1,
      strikeRate: 146.43,
      isOut: true,
      dismissalText: "run out (M Theekshana)",
    },
    "I Kishan": {
      runs: 17,
      ballsFaced: 12,
      fours: 1,
      sixes: 1,
      strikeRate: 141.67,
      isOut: true,
      dismissalText: "c S Dube b M Pathirana",
    },
    "S Yadav": {
      runs: 47,
      ballsFaced: 27,
      fours: 4,
      sixes: 2,
      strikeRate: 174.07,
      isOnStrike: true,
    },
    "T Varma": {
      runs: 12,
      ballsFaced: 9,
      fours: 1,
      sixes: 0,
      strikeRate: 133.33,
      isNonStriker: true,
    },
  };
  const cskBowlStats: any = {
    "D Chahar": { oversBowled: 3, runsConceded: 20, wickets: 0, maidens: 0 },
    "T Deshpande": { oversBowled: 3, runsConceded: 24, wickets: 0, maidens: 0 },
    "M Theekshana": {
      oversBowled: 3,
      runsConceded: 28,
      wickets: 0,
      maidens: 0,
    },
    "M Pathirana": { oversBowled: 2, runsConceded: 19, wickets: 1, maidens: 0 },
    "R Jadeja": { oversBowled: 0.2, runsConceded: 5, wickets: 0, maidens: 0 },
  };

  await db.match.upsert({
    where: { id: miCskId },
    update: {},
    create: {
      id: miCskId,
      title: "Mumbai Indians vs Chennai Super Kings, Match 12",
      series: "Indian Premier League 2026",
      format: MatchFormat.FRANCHISE,
      status: MatchStatus.LIVE,
      statusText: "MI need 89 runs in 52 balls",
      currentStatusText: "MI need 89 runs in 52 balls · CSK 184/6",
      teamA: "Mumbai Indians",
      teamB: "Chennai Super Kings",
      teamAShort: "MI",
      teamBShort: "CSK",
      venue: "Wankhede Stadium",
      city: "Mumbai",
      country: "India",
      startTime: new Date(Date.now() - 2.5 * 3600_000),
      toss: "CSK won the toss and elected to bat",
      featured: true,
      innings: 2,
      nextSeq: 69,
      teamAScore: 96,
      teamAWickets: 2,
      teamAOvers: 11.2,
      battingTeam: "Mumbai Indians",
      teamBScore: 184,
      teamBWickets: 6,
      teamBOvers: 20,
      target: 185,
      currentRunRate: 8.47,
      requiredRunRate: 10.27,
      recentOvers: "• 4 1 | 6 1 4 | 1 W 1 4",
      inningsSummaries: {
        create: [
          {
            inningsNo: 1,
            battingTeam: "Chennai Super Kings",
            bowlingTeam: "Mumbai Indians",
            runs: 184,
            wickets: 6,
            overs: 20,
            extras: 9,
            target: null,
            fallOfWickets:
              "1-32 (D Conway, 3.4), 2-58 (R Gaikwad, 6.2), 3-96 (A Rahane, 10.5), 4-131 (S Dube, 14.3), 5-160 (MS Dhoni, 17.4), 6-178 (R Jadeja, 19.4)",
          },
        ],
      },
    },
  });
  await seedSquad(
    miCskId,
    "A",
    MI_SQUAD("Mumbai Indians").map((p, i) => ({
      ...p,
      stats: { ...(miBatStats[p.short] || {}), battingOrder: i + 1 },
    })),
  );
  await seedSquad(
    miCskId,
    "B",
    CSK_SQUAD("Chennai Super Kings").map((p) => ({
      ...p,
      stats: cskBowlStats[p.short] || {},
    })),
  );
  for (const [name, s] of Object.entries(miBatStats)) {
    const mp = await db.matchPlayer.findFirst({
      where: { matchId: miCskId, player: { shortName: name } },
    });
    if (mp) await db.matchPlayer.update({ where: { id: mp.id }, data: s });
  }
  await seedBalls(miCskId, 2, miOvers, new Map(), new Map(), 1);

  // ---------------- UPCOMING (3) ----------------
  const upcoming = [
    {
      id: "ind-aus-odi-3",
      title: "India vs Australia, 3rd ODI",
      series: "Australia tour of India 2026",
      format: MatchFormat.ODI,
      teamA: "India",
      teamB: "Australia",
      teamAShort: "IND",
      teamBShort: "AUS",
      venue: "Rajiv Gandhi International Stadium",
      city: "Hyderabad",
      country: "India",
      startTime: timeAt(2, 14),
      toss: "Toss to follow",
      statusText: "Match starts in 2 days · 2:00 PM IST",
    },
    {
      id: "ind-eng-t20-1",
      title: "India vs England, 1st T20I",
      series: "England tour of India 2026",
      format: MatchFormat.T20,
      teamA: "India",
      teamB: "England",
      teamAShort: "IND",
      teamBShort: "ENG",
      venue: "Eden Gardens",
      city: "Kolkata",
      country: "India",
      startTime: timeAt(5, 19),
      toss: "Toss to follow",
      statusText: "Match starts in 5 days · 7:00 PM IST",
    },
    {
      id: "mi-rcb-t20-1",
      title: "Mumbai Indians vs Royal Challengers Bengaluru, Match 15",
      series: "Indian Premier League 2026",
      format: MatchFormat.FRANCHISE,
      teamA: "Mumbai Indians",
      teamB: "Royal Challengers Bengaluru",
      teamAShort: "MI",
      teamBShort: "RCB",
      venue: "Wankhede Stadium",
      city: "Mumbai",
      country: "India",
      startTime: timeAt(3, 19.5),
      toss: "Toss to follow",
      statusText: "Match starts in 3 days · 7:30 PM IST",
    },
  ];
  for (const u of upcoming) {
    await db.match.upsert({
      where: { id: u.id },
      update: {},
      create: { ...u, status: MatchStatus.UPCOMING },
    });
    await seedSquad(
      u.id,
      "A",
      IND_SQUAD(u.teamA, "India").map((p, i) => ({
        ...p,
        stats: { battingOrder: i + 1 },
      })),
    );
    if (u.teamB === "Australia")
      await seedSquad(u.id, "B", AUS_SQUAD(u.teamB, "Australia"));
    else if (u.teamBShort === "RCB")
      await seedSquad(
        u.id,
        "B",
        [
          {
            name: "Faf du Plessis",
            short: "F du Plessis",
            role: PlayerRole.BATTER,
            captain: true,
            team: u.teamB,
            country: "South Africa",
          },
          {
            name: "Virat Kohli",
            short: "V Kohli",
            role: PlayerRole.BATTER,
            team: u.teamB,
            country: "India",
          },
          {
            name: "Rajat Patidar",
            short: "R Patidar",
            role: PlayerRole.BATTER,
            team: u.teamB,
            country: "India",
          },
          {
            name: "Glenn Maxwell",
            short: "G Maxwell",
            role: PlayerRole.ALL_ROUNDER,
            team: u.teamB,
            country: "Australia",
          },
          {
            name: "Dinesh Karthik",
            short: "D Karthik",
            role: PlayerRole.WICKET_KEEPER,
            team: u.teamB,
            country: "India",
          },
          {
            name: "Cameron Green",
            short: "C Green",
            role: PlayerRole.ALL_ROUNDER,
            team: u.teamB,
            country: "Australia",
          },
          {
            name: "Mohammed Siraj",
            short: "M Siraj",
            role: PlayerRole.BOWLER,
            team: u.teamB,
            country: "India",
          },
          {
            name: "Yash Dayal",
            short: "Y Dayal",
            role: PlayerRole.BOWLER,
            team: u.teamB,
            country: "India",
          },
          {
            name: "Karn Sharma",
            short: "Karn Sharma",
            role: PlayerRole.BOWLER,
            team: u.teamB,
            country: "India",
          },
          {
            name: "Lockie Ferguson",
            short: "L Ferguson",
            role: PlayerRole.BOWLER,
            team: u.teamB,
            country: "New Zealand",
          },
          {
            name: "Alzarri Joseph",
            short: "A Joseph",
            role: PlayerRole.BOWLER,
            team: u.teamB,
            country: "West Indies",
          },
        ].map((p, i) => ({ ...p, stats: { battingOrder: i + 1 } })),
      );
    else
      await seedSquad(
        u.id,
        "B",
        [
          {
            name: "Jos Buttler",
            short: "J Buttler",
            role: PlayerRole.WICKET_KEEPER,
            team: u.teamB,
            country: "England",
          },
          {
            name: "Phil Salt",
            short: "P Salt",
            role: PlayerRole.BATTER,
            team: u.teamB,
            country: "England",
          },
          {
            name: "Harry Brook",
            short: "H Brook",
            role: PlayerRole.BATTER,
            team: u.teamB,
            country: "England",
          },
          {
            name: "Ben Stokes",
            short: "B Stokes",
            role: PlayerRole.ALL_ROUNDER,
            captain: true,
            team: u.teamB,
            country: "England",
          },
          {
            name: "Liam Livingstone",
            short: "L Livingstone",
            role: PlayerRole.ALL_ROUNDER,
            team: u.teamB,
            country: "England",
          },
          {
            name: "Sam Curran",
            short: "S Curran",
            role: PlayerRole.ALL_ROUNDER,
            team: u.teamB,
            country: "England",
          },
          {
            name: "Jofra Archer",
            short: "J Archer",
            role: PlayerRole.BOWLER,
            team: u.teamB,
            country: "England",
          },
          {
            name: "Adil Rashid",
            short: "A Rashid",
            role: PlayerRole.BOWLER,
            team: u.teamB,
            country: "England",
          },
          {
            name: "Mark Wood",
            short: "M Wood",
            role: PlayerRole.BOWLER,
            team: u.teamB,
            country: "England",
          },
          {
            name: "Reece Topley",
            short: "R Topley",
            role: PlayerRole.BOWLER,
            team: u.teamB,
            country: "England",
          },
          {
            name: "Chris Woakes",
            short: "C Woakes",
            role: PlayerRole.BOWLER,
            team: u.teamB,
            country: "England",
          },
        ].map((p, i) => ({ ...p, stats: { battingOrder: i + 1 } })),
      );
  }

  // ---------------- COMPLETED (1) ----------------
  const doneId = "ind-aus-odi-1";
  await db.match.upsert({
    where: { id: doneId },
    update: {},
    create: {
      id: doneId,
      title: "India vs Australia, 1st ODI",
      series: "Australia tour of India 2026",
      format: MatchFormat.ODI,
      status: MatchStatus.COMPLETED,
      statusText: "India won by 5 wickets",
      currentStatusText: "India won by 5 wickets",
      teamA: "India",
      teamB: "Australia",
      teamAShort: "IND",
      teamBShort: "AUS",
      venue: "Narendra Modi Stadium",
      city: "Ahmedabad",
      country: "India",
      startTime: new Date(Date.now() - 3 * 24 * 3600_000),
      toss: "Australia won the toss and elected to bat",
      result: "India won by 5 wickets",
      teamAScore: 262,
      teamAWickets: 5,
      teamAOvers: 47.2,
      battingTeam: "India",
      teamBScore: 258,
      teamBWickets: 10,
      teamBOvers: 48.4,
      inningsSummaries: {
        create: [
          {
            inningsNo: 1,
            battingTeam: "Australia",
            bowlingTeam: "India",
            runs: 258,
            wickets: 10,
            overs: 48.4,
            extras: 11,
            target: null,
            fallOfWickets:
              "1-24 (T Head, 4.1), 2-89 (D Warner, 17.2), 3-122 (S Smith, 25.5), 4-166 (M Labuschagne, 33.2), 5-197 (G Maxwell, 38.4), 6-214 (M Stoinis, 41.2), 7-231 (A Carey, 43.6), 8-245 (P Cummins, 45.4), 9-254 (N Lyon, 47.5), 10-258 (J Hazlewood, 48.4)",
          },
          {
            inningsNo: 2,
            battingTeam: "India",
            bowlingTeam: "Australia",
            runs: 262,
            wickets: 5,
            overs: 47.2,
            extras: 8,
            target: 259,
            fallOfWickets:
              "1-51 (R Sharma, 8.3), 2-102 (S Gill, 18.1), 3-158 (V Kohli, 29.4), 4-201 (S Iyer, 37.2), 5-238 (KL Rahul, 43.5)",
          },
        ],
      },
    },
  });
  await seedSquad(
    doneId,
    "A",
    IND_SQUAD("India", "India").map((p, i) => ({
      ...p,
      stats: {
        battingOrder: i + 1,
        runs: [51, 34, 62, 28, 41, 0, 18, 0, 0, 0, 5][i] || 0,
        ballsFaced: [48, 39, 71, 31, 44, 0, 15, 0, 0, 0, 4][i] || 0,
        fours: [6, 3, 7, 2, 3, 0, 1, 0, 0, 0, 0][i] || 0,
        sixes: [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0][i] || 0,
        wickets: p.role === PlayerRole.BOWLER ? 2 : 0,
        oversBowled: p.role === PlayerRole.BOWLER ? 9.4 : 0,
        runsConceded: p.role === PlayerRole.BOWLER ? 42 : 0,
        dismissalText: p.id === "" ? null : undefined,
      },
    })),
  );
  await seedSquad(
    doneId,
    "B",
    AUS_SQUAD("Australia", "Australia").map((p, i) => ({
      ...p,
      stats: {
        battingOrder: i + 1,
        runs: [24, 61, 48, 35, 22, 17, 19, 11, 8, 4, 1][i] || 0,
        ballsFaced: [21, 58, 62, 40, 14, 19, 25, 9, 7, 6, 3][i] || 0,
        fours: [3, 7, 5, 3, 1, 1, 1, 1, 0, 0, 0][i] || 0,
        sixes: [1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0][i] || 0,
        wickets: p.role === PlayerRole.BOWLER ? 1 : 0,
        oversBowled: p.role === PlayerRole.BOWLER ? 9.2 : 0,
        runsConceded: p.role === PlayerRole.BOWLER ? 48 : 0,
      },
    })),
  );

  // ---------------- Admin user ----------------
  // Repeatable + safe: upsert with create/update so the password and role stay
  // in sync with ADMIN_EMAIL/ADMIN_PASSWORD on every seed run. Note: the
  // ADMIN_PASSWORD is changed ONLY for the seeded admin account.
  const email = (
    process.env.ADMIN_EMAIL || "admin@krikbuzz.local"
  ).toLowerCase();
  const adminPassword =
    process.env.ADMIN_PASSWORD || "change-this-password";
  const passwordHash = await bcrypt.hash(adminPassword, 12);
  await db.user.upsert({
    where: { email },
    update: { role: "admin", passwordHash },
    create: {
      email,
      name: "Krikbuzz Admin",
      role: "admin",
      passwordHash,
    },
  });
  console.log("Seed complete.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
