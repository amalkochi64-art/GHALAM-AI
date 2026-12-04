import { SalesEngine } from "../sales/engine/sales-engine";
import { CustomerProfile } from "../customer-intelligence/models/customer-profile";


const salesEngine = new SalesEngine();



const customer: CustomerProfile = {

    id: "001",

    name: "Ali",

    phone: "09120000000",

    budget: "10000000",

    interests: [
        "طµظ†ط¯ظ„غŒ ظ…ط¯غŒط±غŒطھغŒ",
        "ظ…غŒط² ظ…ط¯غŒط±غŒطھ"
    ],

    purchaseStage: "HOT_LEAD"

};



console.log(
    "ًں”¥ SALES ENGINE TEST START"
);



const result =
salesEngine.analyze(customer);



console.log(
    "CUSTOMER:",
    customer
);



console.log(
    "SALES RESULT:",
    result
);

