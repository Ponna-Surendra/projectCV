import React from 'react';

export default function HomeView({ userName }) {
  return (
    <div className="home-view">
      <h2 className="home-welcome-title">Welcome, {userName || 'User'}</h2>
    </div>
  );
}
