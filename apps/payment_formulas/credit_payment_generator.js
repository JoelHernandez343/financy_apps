const beginning = 86;
const end = 162;
const c = "debt!$N";

for (let i = beginning; i <= end; ) {
  console.log(`=-${c}${i}`);
  console.log(`=-${c}${i + 1} - ${c}${i + 2} - ${c}${i + 3}`);
  i += 4;
}
