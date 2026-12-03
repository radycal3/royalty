'use client';

import { useState, type ReactNode } from 'react';
import { Sparkles, FlaskConical, Users } from 'lucide-react';
import AnalistaTab from './AnalistaTab';
import DecisionesTab from './DecisionesTab';
import MesaTab from './mesa/MesaTab';

export default function LaboratorioPage() {
  const [tab, setTab] = useState<'mesa' | 'analista' | 'decisiones'>('mesa');
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-gold-dark">Crecimiento · Laboratorio</p>
        <h1 className="text-text-primary">Tu socio</h1>
        <p className="mt-2 text-sm text-text-secondary">Tu mesa de socios, tu analista de negocio y el seguimiento de decisiones.</p>
      </div>

      <div className="flex gap-1 border-b border-border">
        <TabBtn active={tab === 'mesa'} onClick={() => setTab('mesa')} icon={<Users className="h-4 w-4" />} label="Mesa de socios" />
        <TabBtn active={tab === 'analista'} onClick={() => setTab('analista')} icon={<Sparkles className="h-4 w-4" />} label="Analista" />
        <TabBtn active={tab === 'decisiones'} onClick={() => setTab('decisiones')} icon={<FlaskConical className="h-4 w-4" />} label="Decisiones" />
      </div>

      {/* Ambos montados (hidden/block) para no perder estado al cambiar de tab */}
      <div className={tab === 'mesa' ? 'block' : 'hidden'}><MesaTab /></div>
      <div className={tab === 'analista' ? 'block' : 'hidden'}><AnalistaTab /></div>
      <div className={tab === 'decisiones' ? 'block' : 'hidden'}><DecisionesTab /></div>
    </div>
  );
}

function TabBtn({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      className={`-mb-px flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
        active ? 'border-gold text-text-primary [&_svg]:text-gold-dark' : 'border-transparent text-text-muted hover:text-text-secondary'
      }`}
    >
      {icon} {label}
    </button>
  );
}
