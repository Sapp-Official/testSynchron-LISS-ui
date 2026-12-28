import React from 'react';
import './moments.css';

/** In Maths, at 3:14 and fifteen seconds, the countdown is pi. Three seconds later it's a countdown again. */
export const Pi = () => (
    <span aria-hidden className="pi">
        {[...'3.14159'].map((letter, i) => <span key={i} style={{ animationDelay: `${i * 70}ms` }}>{letter}</span>)}
    </span>
);
