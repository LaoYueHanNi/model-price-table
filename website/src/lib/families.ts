/* Complete palette for all 23+ model families, tuned for both dark & light themes. */

export type FamilyTheme = {
  color: string;
  lightColor: string;
  mono: string;
};

const palette: Record<string, FamilyTheme> = {
  claude:       { color: '#e88b5a', lightColor: '#b55429', mono: 'CL' },
  gpt:          { color: '#4ad6a7', lightColor: '#137c5c', mono: 'GP' },
  google:       { color: '#6ea8fe', lightColor: '#2563eb', mono: 'GG' },
  deepseek:     { color: '#7aaaff', lightColor: '#3b66d4', mono: 'DS' },
  kimi:         { color: '#8f96ff', lightColor: '#4849a8', mono: 'KM' },
  glm:          { color: '#94cf5e', lightColor: '#4c7c22', mono: 'GL' },
  qwen:         { color: '#b88cff', lightColor: '#6d3ec4', mono: 'QW' },
  minimax:      { color: '#f07bbd', lightColor: '#ad357c', mono: 'MM' },
  doubao:       { color: '#5ec2f7', lightColor: '#1b6fa3', mono: 'DB' },
  'spacex-ai':  { color: '#b4c2d1', lightColor: '#475569', mono: 'SX' },
  microsoft:    { color: '#58c4dc', lightColor: '#0e7490', mono: 'MS' },
  mimo:         { color: '#f59f5b', lightColor: '#c25915', mono: 'MI' },
  mistral:      { color: '#fb8c52', lightColor: '#c84b11', mono: 'MR' },
  step:         { color: '#5ed4c6', lightColor: '#0f766e', mono: 'ST' },
  pareto:       { color: '#e2a3ff', lightColor: '#8632b8', mono: 'PA' },
  typesafe:     { color: '#67b8f7', lightColor: '#1d69b8', mono: 'TS' },
  meta:         { color: '#5ea1ff', lightColor: '#1d4ed8', mono: 'MT' },
  tencent:      { color: '#52b8f2', lightColor: '#0369a1', mono: 'TC' },
  baidu:        { color: '#709bff', lightColor: '#2952cc', mono: 'BD' },
  amazon:       { color: '#f4b144', lightColor: '#b4690e', mono: 'AM' },
  subquadratic: { color: '#c4a6ff', lightColor: '#6d44b8', mono: 'SQ' },
  perplexity:   { color: '#4dd4ce', lightColor: '#0e7470', mono: 'PX' },
  other:        { color: '#9ba3b0', lightColor: '#5c6675', mono: 'OT' },
  unassigned:   { color: '#8a93a2', lightColor: '#64748b', mono: '--' },
};

export function familyColor(id: string | undefined): FamilyTheme {
  if (!id) return palette.unassigned!;
  return palette[id] ?? {
    color: '#9ba3b0',
    lightColor: '#5c6675',
    mono: id.slice(0, 2).toUpperCase(),
  };
}
