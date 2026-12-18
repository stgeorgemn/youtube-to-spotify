const monthsAsWord = {
  '01': 'Jan',
  '02': 'Feb',
  '03': 'Mar',
  '04': 'Apr',
  '05': 'May',
  '06': 'Jun',
  '07': 'Jul',
  '08': 'Aug',
  '09': 'Sep',
  10: 'Oct',
  11: 'Nov',
  12: 'Dec',
};

const monthsAsFullWord = {
  '01': 'January',
  '02': 'February',
  '03': 'March',
  '04': 'April',
  '05': 'May',
  '06': 'June',
  '07': 'July',
  '08': 'August',
  '09': 'September',
  10: 'October',
  11: 'November',
  12: 'December',
};

const monthsAsNumber = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  sept: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

function getMonthAsNumber(month) {
  return monthsAsNumber[String(month).toLowerCase()];
}

/**
 * Parses dates of the form `20231022` (year 2023, month 10 (October), day 22)
 * or ISO dates such as `2026-12-18T14:31:35+00:00`.
 * @param date
 * @returns {{month: *, year: string, monthAsNumber: string, monthAsFullWord: *, day: string}}
 */
function parseDate(date) {
  const value = String(date || '').trim();
  let year;
  let month;
  let day;

  const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    [, year, month, day] = isoMatch;
  } else {
    year = value.substring(0, 4);
    month = value.substring(4, 6);
    day = value.substring(6, 8);
  }

  return { year, month: monthsAsWord[month], monthAsNumber: month, monthAsFullWord: monthsAsFullWord[month], day };
}

function getMonthAsFullWord(monthAsNumber) {
  return monthsAsFullWord[monthAsNumber];
}

/**
 * Compare dates of the form 'October 2023'
 * Example: if date1 is 'October 2023' and date2 is 'December 2023' the function will return -1
 * @param date1
 * @param date2
 * @return -1 if date1 is before date2, 0 if date1 is equal to date2, 1 if date1 is after date2
 */
function compareDates(date1, date2) {
  const date1AsNumber = getDateAsNumber(date1);
  const date2AsNumber = getDateAsNumber(date2);
  if (date1AsNumber < date2AsNumber) {
    return -1;
  }
  if (date1AsNumber === date2AsNumber) {
    return 0;
  }
  return 1;
}

/**
 * Gets date of the form 'October 2023' as number
 * Example: 'October 2023' is 202310
 * Example: 'June 2022' is 202206
 * @param date
 */
function getDateAsNumber(date) {
  const [monthAsFullWord, year] = date.split(' ');
  const monthAsNumber = getMonthAsNumber(monthAsFullWord);
  return parseInt(`${year}${monthAsNumber}`, 10);
}

/**
 * Converts a parsed date ({ year, monthAsNumber, day }) or upload_date string to a local Date at noon.
 * Returns null when the date is invalid.
 */
function toLocalDate(parsedDate) {
  if (!parsedDate || !parsedDate.year || !parsedDate.monthAsNumber || !parsedDate.day) {
    return null;
  }
  const year = Number(parsedDate.year);
  const month = Number(parsedDate.monthAsNumber);
  const day = Number(parsedDate.day);
  if (!year || !month || !day) {
    return null;
  }
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date;
}

module.exports = {
  parseDate,
  getMonthAsFullWord,
  compareDates,
  toLocalDate,
};
