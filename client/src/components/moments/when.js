/** When the small surprises happen. Pure, so each one can be checked against a date. */

const PI_AT = 15 * 60 + 14 + 15 / 60;
/** 3:14:15 in the afternoon, for three seconds. */
export const isPiTime = (minutes) => minutes >= PI_AT && minutes < PI_AT + 3 / 60;
export const inMaths = (subject) => /^math/i.test(String(subject || ''));
