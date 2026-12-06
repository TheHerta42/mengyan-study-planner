import React from 'react';
import {Home,CalendarDays,LayoutDashboard,NotebookPen,Layers,Timer,Heart,BarChart3,Trophy,MessageSquare,Library,HardDrive,Settings} from 'lucide-react';
const icons={home:Home,tasks:CalendarDays,week:LayoutDashboard,practice:NotebookPen,phases:Layers,focus:Timer,moods:Heart,reports:BarChart3,growth:Trophy,chat:MessageSquare,library:Library,sync:HardDrive,settings:Settings};
export function NavIcon({route}){const Icon=icons[route]||Home;return <Icon size={20} aria-hidden="true"/>;}
export function OriginalParticles(){return <div className="original-petals" aria-hidden="true">{Array.from({length:12},(_,i)=><i key={i} style={{left:(i*29+7)%100+'%',animationDelay:-(i*3)+'s',animationDuration:(18+i%5*3)+'s'}}/>)}</div>;}
