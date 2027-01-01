# TableTurn – apne computer par kaise chalayein (Windows)

## Pehle ye do cheezein install honi chahiye
| Software | Version | Kahan se |
|---|---|---|
| Node.js | 22.12 ya naya | https://nodejs.org (LTS) |
| PostgreSQL | 14 ya naya | https://www.postgresql.org/download/windows/ |

PostgreSQL install karte waqt jo **password** rakha tha, wo setup mein poochha jayega.
Redis ki zaroorat nahi hai (sirf menu CSV import ke liye chahiye).

## Step by step

1. ZIP par right-click → **Extract All**. ZIP ke andar se seedha mat chalana. Chhota path rakho, jaise `C:\TableTurn`.
2. Agar purana TableTurn chal raha hai to uski saari terminal windows band karo.
3. Folder kholo aur **`SETUP.bat`** par double-click karo. (Windows roke to *More info → Run anyway*.)
4. Sawalon mein sirf password likhna hai, baaki par **Enter** dabao.
5. 2–5 minute baad `✅ Setup poora ho gaya` dikhega. Ye kaam sirf ek baar karna hai.
6. **`START.bat`** par double-click karo. Browser mein http://localhost:5173 khul jayega.
7. **`LOGIN-DETAILS.txt`** kholo aur Company ID, Email, Password login screen par daalo.
8. Band karne ke liye us terminal window mein **Ctrl + C**. Dobara chalane ke liye sirf `START.bat`.

## Pehli baar: Pongal booking chalu karna
Pongal ki price, advance % aur limits client ne abhi confirm nahi ki hain, isliye ye khaali hain
aur jab tak nahi bharoge booking band rahegi.

Left menu → **Pongal Bookings** → dahine **Booking Setup**:

| Field | Sirf TEST ke liye (client ki value NAHI hai) |
|---|---|
| Price per thali | 100 |
| Advance payment (%) | 50 |
| Limit per time slot | 20 |
| Daily limit | 200 |
| Booking opens | aaj ki date (asli date 02-01-2027 hai) |
| Branches taking bookings | jinpar booking leni ho unhe tick karo |

**Save setup** dabao, upar *Branch Selection* mein ek branch chuno, phir booking banao.
Asli use se pehle client ki values bharo aur *Booking opens* wapas 02-01-2027 karo.

## Test karne ka checklist
1. Login → Dashboard khulta hai, 6 branches dikhti hain.
2. **New Order** → items cart mein daalo → order place karo.
3. **Kitchen Display** → ek branch aur *Main Kitchen* chuno → order ACCEPTED → PREPARING → READY.
4. **Orders / Reports** → wahi order dikhta hai.
5. **Pongal Bookings** → booking → *Mark Advance Received* → *Mark Balance Received* → *Mark Collected* → *Print* → *Export CSV*.
6. **Kitchen Report** tab → time slot ke hisaab se thali count.

## Problem aaye to
| Message | Matlab / hal |
|---|---|
| `P1000` / Authentication failed | PostgreSQL password galat. `SETUP.bat` dobara chalao. |
| `P1001` / Can't reach database | PostgreSQL service band hai. Start menu → *Services* → `postgresql` → Start. |
| `Port 5000 pehle se chal raha hai` | Purana server chal raha hai. Uski window band karo. |
| `npm ci` fail | Internet check karo, antivirus thodi der band karke dobara chalao. |
| Login fail | `LOGIN-DETAILS.txt` wali Company ID hi use karo (har database ki alag hoti hai). |
| Stock khatam | Ye test stock hai (har item 100). Menu Management / inventory se badlo. |

## Jo jaan lena zaroori hai
- `LOGIN-DETAILS.txt` ka password sirf local testing ke liye hai. Live server par `SEED_OWNER_PASSWORD` alag set karo.
- Menu `frontend/src/menuData.ts` se aata hai (sirf wo items jo active hain aur price hai). Stock 100 test value hai.
- *Menu Management* mein neeche wali **Client Menu List** khaali dikhegi; uska data is project mein nahi hai.
- Purane Pongal demo bookings jo browser mein save thi, wo naye database mein nahi aati.
- Online payment gateway jura hua **nahi** hai. Paisa milne par staff button se mark karta hai.
- `.env` file kisi ko mat bhejo aur GitHub par mat daalo.
