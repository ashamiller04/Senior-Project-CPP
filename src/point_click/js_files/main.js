//tracks score and loops through exercises and problems

let basic_header = "Score: ";
let score = 0;

let clicks = 0;
let chest = "";


//doesn't cover for clicking to show details, and then clicking a diff chest
function handleClickChest(exercise, problem, chest) {

    if (clicks === 0) {
        showDetails(exercise, problem, chest);
        clicks += 1;

    }
    else if (clicks === 1) {
        checkCorrect(exercise, problem, chest);
        clicks = 0;
    }
    else {
        alert("what");
    }
}


//Think I'll just make 9 of these for each exercise
function goNextProb1(curr_prob, next_prob) {
    var curr_img = document.getElementById(curr_prob); //eg: P1

    var chest1 = document.getElementById("chest1");
    var chest2 = document.getElementById("chest2");

    //change map image
    if (next_prob === "p2") {
        curr_img.src = "images/ex1-p2-map.png";

        chest1.useMap = "#ex1p2W";
        chest2.useMap = "#ex1p2";


        chest1.src = "images/chest.png";
        chest2.src = "images/chest.png";
        //chest3.src = "images/chest.png";

    }
    else if (next_prob === "p3") {
        curr_img.src = "images/ex1-p3-map.png";

        chest1.useMap = "#ex1p3W";
        chest2.useMap = "#ex1p3";

        chest1.src = "images/chest.png";
        chest2.src = "images/chest.png";

        //for Ex2
        curr_img.id = "P2";
    }
    else {
        alert("what");
    }
}


function goNextProb2(curr_prob, next_prob) {
    var curr_img = document.getElementById(curr_prob); //eg: P2

    var chest1 = document.getElementById("chest1");
    var chest2 = document.getElementById("chest2");
    var chest3 = document.getElementById("chest3");

    //change map image
    if (next_prob === "p1") {
        //for testing, change to actual problem later
        curr_img.src = "images/blank_map.png";

        chest1.useMap = "#ex2p1A";
        chest2.useMap = "#ex2p1B";
        chest3.useMap = "#ex2p1";


        chest1.src = "images/chest.png";
        chest2.src = "images/chest.png";
        chest3.src = "images/chest.png";

    }
    else if (next_prob === "p2") {
        //for testing, change to actual problem later, unless this is about nullptr
        curr_img.src = "images/blank_map.png";

        chest1.useMap = "#ex2p2";
        chest2.useMap = "#ex2p2A";
        chest3.useMap = "#ex2p2B";

        chest1.src = "images/chest.png";
        chest2.src = "images/chest.png";
        chest3.src = "images/chest.png";
    }
    else if (next_prob === "p3") {
        //for testing, change to actual problem later
        curr_img.src = "images/blank-map.png";

        chest1.useMap = "#ex2p3A";
        chest2.useMap = "#ex2p3B";
        chest3.useMap = "#ex2p3";

        chest1.src = "images/chest.png";
        chest2.src = "images/chest.png";
        chest3.src = "images/chest.png";

        //For Ex3
        curr_img.id = "P3";
    }
    else {
        alert("what");
    }
}