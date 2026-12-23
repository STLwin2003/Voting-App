import React from 'react';
import { motion } from 'framer-motion';

interface PageTransitionProps {
  children: React.ReactNode;
  className?: string;
}

export const PageTransition: React.FC<PageTransitionProps> = ({
  children,
  className = '',
}) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -12 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className={`min-h-screen w-full ${className}`}
    >
      {children}
    </motion.div>
  );
};

// Card တွေ / Section တွေ တစ်ခုချင်းစီ ဆင့်ပေါ်စေချင်ရင် သုံးဖို့
export const fadeUpItem = {
  hidden: { opacity: 0, y: 18 },
  visible: (delay = 0) => ({
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.35,
      delay,
      ease: [0.22, 1, 0.36, 1] as const,
    },
  }),
};