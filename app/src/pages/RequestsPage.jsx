import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import HwRequestsList from '../components/HwRequestsList';

export default function RequestsPage({
  hwRequests = [],
  members = [],
  currentUser,
  currentProfile,
  onReloadAll,
  onShowToast
}) {
  const [refreshing, setRefreshing] = useState(false);
  const isAdmin = currentProfile?.role === 'admin' || currentProfile?.role === 'super_admin';
  const pendingCount = hwRequests.filter(r => r.status === 'pending').length;

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([onReloadAll?.(), new Promise(r => setTimeout(r, 450))]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="page-wrap">
      <div className="page-header">
        <div className="page-title-block">
          <div className="page-eyebrow">Запросы · {pendingCount > 0 ? `ждут ${pendingCount}` : hwRequests.length}</div>
          <h1 className="page-title">Запросы ДЗ</h1>
        </div>
        <div className="header-actions">
          <button type="button" className="icon-pill-btn" onClick={handleRefresh} aria-label="Обновить">
            <RefreshCw size={16} className={refreshing ? 'spin-icon' : ''} />
          </button>
        </div>
      </div>

      <HwRequestsList
        hwRequests={hwRequests}
        members={members}
        currentUser={currentUser}
        isAdmin={isAdmin}
        onReloadAll={onReloadAll}
        onShowToast={onShowToast}
      />
    </div>
  );
}
