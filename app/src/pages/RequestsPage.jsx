import React from 'react';
import HwRequestsList from '../components/HwRequestsList';
import StickyPageHeader from '../components/StickyPageHeader';

export default function RequestsPage({
  hwRequests = [],
  members = [],
  currentUser,
  currentProfile,
  onReloadAll,
  onShowToast,
  isOffline = false,
  isSyncing = false
}) {
  const isAdmin = currentProfile?.role === 'admin' || currentProfile?.role === 'super_admin';
  const pendingCount = hwRequests.filter(r => r.status === 'pending').length;

  return (
    <div className="page-wrap">
      <StickyPageHeader
        eyebrow={`Запросы · ${pendingCount > 0 ? `ждут ${pendingCount}` : hwRequests.length}`}
        title="Запросы ДЗ"
        isOffline={isOffline}
        isSyncing={isSyncing}
        onRetrySync={onReloadAll}
      />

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
