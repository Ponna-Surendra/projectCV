import React from 'react';
import {
  ArrowRight,
  BarChart3,
  Bot,
  LayoutDashboard,
} from 'lucide-react';
import { OBJECT_NAV_ITEMS } from './ObjectDropdown.jsx';

const OBJECT_DESCRIPTIONS = {
  Lead: 'Track incoming prospects and qualify new sales leads.',
  Account: 'Manage companies, partners, and customer organizations.',
  Contact: 'View and update individual people linked to accounts.',
  Opportunity: 'Monitor active sales deals, amounts, and closing dates.',
  Case: 'Resolve customer support tickets, priorities, and statuses.',
};

const UPCOMING_MODULES = [
  {
    title: 'AI Agent',
    description: 'Automate CRM queries and record updates with an intelligent assistant.',
    icon: Bot,
    color: '#0176d3',
    bg: '#e8f3fc',
  },
  {
    title: 'Reports',
    description: 'Build custom tabular and summary reports across standard objects.',
    icon: BarChart3,
    color: '#059669',
    bg: '#d1fae5',
  },
  {
    title: 'Dashboards',
    description: 'Visualize pipeline health, lead conversion, and case metrics.',
    icon: LayoutDashboard,
    color: '#7c3aed',
    bg: '#ede9fe',
  },
];

export default function HomeView({ userName, onSelectObject }) {
  const objectItems = OBJECT_NAV_ITEMS.filter((item) => item.key !== 'Home');

  return (
    <div className="home-view">
      <div className="home-welcome">
        <div>
          <h2>Welcome{userName ? `, ${userName}` : ''}</h2>
          <p>Select a Salesforce standard object to view, create, edit, or delete records.</p>
        </div>
      </div>

      <section className="home-section">
        <h3 className="home-section-title">Standard Objects</h3>
        <div className="home-grid">
          {objectItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                className="home-card"
                onClick={() => onSelectObject(item.key)}
              >
                <div
                  className="home-card-icon"
                  style={{ color: item.color, backgroundColor: item.bg }}
                >
                  <Icon size={20} />
                </div>
                <div className="home-card-body">
                  <strong>{item.label}</strong>
                  <p>{OBJECT_DESCRIPTIONS[item.key]}</p>
                </div>
                <ArrowRight size={16} className="home-card-arrow" />
              </button>
            );
          })}
        </div>
      </section>

      <section className="home-section">
        <h3 className="home-section-title">Workspace Roadmap</h3>
        <div className="home-grid home-grid-3">
          {UPCOMING_MODULES.map((mod) => {
            const Icon = mod.icon;
            return (
              <div key={mod.title} className="home-card is-upcoming">
                <div
                  className="home-card-icon"
                  style={{ color: mod.color, backgroundColor: mod.bg }}
                >
                  <Icon size={20} />
                </div>
                <div className="home-card-body">
                  <div className="home-card-title-row">
                    <strong>{mod.title}</strong>
                    <span className="coming-badge">Coming Soon</span>
                  </div>
                  <p>{mod.description}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
