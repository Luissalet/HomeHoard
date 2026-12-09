import React from 'react';

export interface FamilyArrivalProps {
  active: boolean;
  title: string;
  children: React.ReactNode;
}

export function FamilyArrival({ children }: FamilyArrivalProps) {
  return <>{children}</>;
}
